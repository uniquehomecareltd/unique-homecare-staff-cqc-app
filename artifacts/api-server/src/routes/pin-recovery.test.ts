import assert from "node:assert/strict";
import crypto from "node:crypto";
import http from "node:http";
import test, { mock, beforeEach, afterEach } from "node:test";
import { eq, inArray } from "drizzle-orm";
import { accountRecoveryTokensTable, db, pool, sessionsTable, usersTable, recoveryRequestWindowsTable } from "@workspace/db";
import app from "../app";
import { hashPassword, verifyPassword } from "../lib/auth";
import { recoveryRequestKey } from "../lib/recovery-request-limiter";

// Persistent limits must not leak between repeat runs of the HTTP fixtures.
async function clearFixtureLimits() {
  const keys = [2, 3, 4, 5, 6].flatMap((n) =>
    [`127.0.0.${n}`, `::ffff:127.0.0.${n}`].map(recoveryRequestKey));
  await db.delete(recoveryRequestWindowsTable).where(inArray(recoveryRequestWindowsTable.key, keys));
}
beforeEach(clearFixtureLimits);
afterEach(clearFixtureLimits);

function reset(server: http.Server, token: string, pin: string): Promise<number> {
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  return new Promise((resolve, reject) => {
    const body = JSON.stringify({ token, pin });
    const request = http.request({
      hostname: "127.0.0.1", port: address.port, path: "/api/auth/reset-pin",
      method: "POST", headers: { "content-type": "application/json", "content-length": Buffer.byteLength(body) },
    }, (response) => {
      response.resume();
      response.on("end", () => resolve(response.statusCode ?? 0));
      response.on("error", reject);
    });
    request.on("error", reject);
    request.setTimeout(15_000, () => request.destroy(new Error("Recovery request timed out")));
    request.end(body);
  });
}

// Use the PostgreSQL wait graph, not sleeps that assume bcrypt has finished.
async function waitForBlocked(pid: number, count: number) {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    const { rows } = await pool.query(`
      WITH RECURSIVE blocked(pid) AS (
        SELECT $1::integer
        UNION
        SELECT a.pid FROM pg_stat_activity a
        JOIN blocked b ON b.pid = ANY(pg_blocking_pids(a.pid))
      )
      SELECT count(*)::integer AS count FROM blocked WHERE pid <> $1
    `, [pid]);
    if (rows[0].count >= count) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.fail(`Expected ${count} recovery requests blocked in PostgreSQL`);
}

function recover(server: http.Server, email: string, localAddress: string) {
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  return new Promise<{ status: number; body: string }>((resolve, reject) => {
    const body = JSON.stringify({ email });
    const request = http.request({
      hostname: "127.0.0.1", port: address.port, localAddress, path: "/api/auth/forgot-password",
      method: "POST", headers: { "content-type": "application/json", "content-length": Buffer.byteLength(body) },
    }, (response) => {
      let result = "";
      response.on("data", (chunk) => { result += chunk; });
      response.on("end", () => resolve({ status: response.statusCode ?? 0, body: result }));
      response.on("error", reject);
    });
    request.on("error", reject);
    request.setTimeout(15_000, () => request.destroy(new Error("Issuance timed out")));
    request.end(body);
  });
}

test("recovery HTTP responses stay generic and the sixth attempt uses the existing 429 contract", async () => {
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, resolve));
  try {
    for (let i = 0; i < 5; i++) {
      const result = await recover(server, `missing-${crypto.randomUUID()}@example.test`, "127.0.0.6");
      assert.equal(result.status, 202);
      assert.deepEqual(JSON.parse(result.body), {
        message: "If an account exists for that email, a recovery link has been sent.",
      });
    }
    const denied = await recover(server, "missing@example.test", "127.0.0.6");
    assert.equal(denied.status, 429);
    assert.deepEqual(JSON.parse(denied.body), {
      error: "Too many recovery attempts. Please wait 15 minutes and try again.",
    });
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

for (const order of ["issue-issue", "issue-reset", "reset-issue"] as const) {
  test(`recovery issuance serializes real HTTP requests: ${order}`, async () => {
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, resolve));
    const userId = `issuance-${crypto.randomUUID()}`;
    const email = `${userId}@example.test`;
    const ip = `127.0.0.${["issue-issue", "issue-reset", "reset-issue"].indexOf(order) + 2}`;
    const token = crypto.randomBytes(32).toString("hex");
    const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
    const sid = `session-${userId}`;
    const initialHash = await hashPassword("12349876");
    const sent: string[] = [];
    process.env.RESEND_API_KEY = "test-resend-key";
    const provider = mock.method(globalThis, "fetch", async (...args: unknown[]) => {
      const payload = JSON.parse((args[1] as { body: string }).body);
      assert.deepEqual(payload.to, [email]);
      sent.push(payload.text.match(/reset-pin\/([a-f0-9]{64})/)[1]);
      return new Response("{}", { status: 200 });
    });
    const blocker = await pool.connect();
    const pending: Promise<unknown>[] = [];
    try {
      await db.insert(usersTable).values({
        id: userId, email, staffCode: userId, passwordHash: initialHash,
      });
      if (order !== "issue-issue") {
        await db.insert(accountRecoveryTokensTable).values({
          userId, tokenHash, expiresAt: new Date(Date.now() + 60_000),
          createdAt: new Date(Date.now() - 20 * 60_000),
        });
      }
      await db.insert(sessionsTable).values({
        sid, sess: { user: { id: userId } }, expire: new Date(Date.now() + 60_000),
      });
      await blocker.query("BEGIN");
      await blocker.query("SELECT id FROM users WHERE id = $1 FOR NO KEY UPDATE", [userId]);
      const { rows } = await blocker.query("SELECT pg_backend_pid() AS pid");
      pending.push(order === "reset-issue"
        ? reset(server, token, "48261937") : recover(server, email, ip));
      await waitForBlocked(rows[0].pid, 1);
      pending.push(order === "issue-reset"
        ? reset(server, token, "48261937") : recover(server, email, ip));
      await waitForBlocked(rows[0].pid, 2);
      assert.equal(sent.length, 0, "no email before issuance commits");
      await blocker.query("COMMIT");
      const results = await Promise.all(pending);
      const generic = await recover(server, `missing-${email}`, ip);
      assert.equal(generic.status, 202);
      if (order === "issue-issue") assert.deepEqual(results, [generic, generic]);
      if (order === "issue-reset") assert.deepEqual(results, [generic, 400]);
      if (order === "reset-issue") assert.deepEqual(results, [200, generic]);
      assert.equal(sent.length, 1, "only one email is sent");
      const stored = await db.select().from(accountRecoveryTokensTable)
        .where(eq(accountRecoveryTokensTable.userId, userId));
      const active = stored.filter((row) => !row.usedAt && !row.revokedAt);
      assert.equal(active.length, 1);
      assert.equal(active[0].tokenHash, crypto.createHash("sha256").update(sent[0]).digest("hex"));
      assert.equal(stored.length, order === "issue-issue" ? 1 : 2);
      if (order !== "issue-issue") {
        const old = stored.find((row) => row.tokenHash === tokenHash)!;
        assert.equal(Boolean(old.usedAt), order === "reset-issue");
        assert.equal(Boolean(old.revokedAt), order === "issue-reset");
      }
      const [user] = await db.select().from(usersTable).where(eq(usersTable.id, userId));
      if (order === "reset-issue") assert.ok(await verifyPassword("48261937", user.passwordHash!));
      else assert.equal(user.passwordHash, initialHash);
      assert.equal((await db.select().from(sessionsTable).where(eq(sessionsTable.sid, sid))).length,
        order === "reset-issue" ? 0 : 1);
      assert.equal(await reset(server, sent[0], "93716284"), 200, "emailed link works");
      assert.equal(await reset(server, sent[0], "87654321"), 400, "emailed link is single-use");
    } finally {
      await blocker.query("ROLLBACK");
      blocker.release();
      await Promise.allSettled(pending);
      provider.mock.restore();
      await db.delete(sessionsTable).where(eq(sessionsTable.sid, sid));
      await db.delete(usersTable).where(eq(usersTable.id, userId));
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
}

test("failed recovery email retires its token and permits retry with the same generic response", async () => {
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const userId = `email-failure-${crypto.randomUUID()}`;
  const email = `${userId}@example.test`;
  let calls = 0;
  process.env.RESEND_API_KEY = "test-resend-key";
  const provider = mock.method(globalThis, "fetch", async () => {
    calls++;
    return new Response("{}", { status: calls === 1 ? 500 : 200 });
  });
  try {
    await db.insert(usersTable).values({ id: userId, email, staffCode: userId });
    const failed = await recover(server, email, "127.0.0.5");
    const [retired] = await db.select().from(accountRecoveryTokensTable)
      .where(eq(accountRecoveryTokensTable.userId, userId));
    assert.ok(retired.revokedAt);
    const retried = await recover(server, email, "127.0.0.5");
    assert.deepEqual(failed, retried);
    assert.equal(retried.status, 202);
    assert.deepEqual(await recover(server, email, "127.0.0.5"), retried);
    assert.equal(calls, 2, "successful retry throttles subsequent requests");
    const stored = await db.select().from(accountRecoveryTokensTable)
      .where(eq(accountRecoveryTokensTable.userId, userId));
    assert.equal(stored.length, 2);
    assert.equal(stored.filter((row) => !row.revokedAt && !row.usedAt).length, 1);
  } finally {
    provider.mock.restore();
    await db.delete(usersTable).where(eq(usersTable.id, userId));
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

for (const firstIndex of [0, 1]) {
  test(`distinct recovery tokens serialize atomically, token ${firstIndex} first`, async () => {
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, resolve));
    const userId = `recovery-${crypto.randomUUID()}`;
    const sid = `recovery-session-${crypto.randomUUID()}`;
    const tokens = [crypto.randomBytes(32).toString("hex"), crypto.randomBytes(32).toString("hex")];
    const hashes = tokens.map((token) => crypto.createHash("sha256").update(token).digest("hex"));
    const pins = ["48261937", "93716284"];
    const initialHash = await hashPassword("12349876");
    const blocker = await pool.connect();
    const pending: Promise<number>[] = [];
    const readUser = async () => (await db.select().from(usersTable).where(eq(usersTable.id, userId)))[0];
    const readTokens = () => db.select().from(accountRecoveryTokensTable)
      .where(eq(accountRecoveryTokensTable.userId, userId));
    const readSession = () => db.select().from(sessionsTable).where(eq(sessionsTable.sid, sid));
    try {
      await db.insert(usersTable).values({ id: userId, passwordHash: initialHash, forcePasswordChange: "true" });
      await db.insert(accountRecoveryTokensTable).values(hashes.map((tokenHash) => ({
        userId, tokenHash, expiresAt: new Date(Date.now() + 60_000),
      })));
      await db.insert(sessionsTable).values({
        sid, sess: { user: { id: userId } }, expire: new Date(Date.now() + 60_000),
      });
      await blocker.query("BEGIN");
      await blocker.query("SELECT id FROM users WHERE id = $1 FOR UPDATE", [userId]);
      const { rows } = await blocker.query("SELECT pg_backend_pid() AS pid");
      pending.push(reset(server, tokens[firstIndex], pins[firstIndex]));
      await waitForBlocked(rows[0].pid, 1);
      pending.push(reset(server, tokens[1 - firstIndex], pins[1 - firstIndex]));
      await waitForBlocked(rows[0].pid, 2);

      assert.equal((await readUser()).passwordHash, initialHash);
      assert.equal((await readUser()).forcePasswordChange, "true");
      assert.ok((await readTokens()).every((token) => !token.usedAt && !token.revokedAt));
      assert.equal((await readSession()).length, 1);

      await blocker.query("COMMIT");
      assert.deepEqual(await Promise.all(pending), [200, 400], "one winner, one invalid link, no server errors");
      const user = await readUser();
      assert.ok(await verifyPassword(pins[firstIndex], user.passwordHash!));
      assert.equal(await verifyPassword(pins[1 - firstIndex], user.passwordHash!), false);
      assert.equal(user.forcePasswordChange, "false");
      const stored = await readTokens();
      const winner = stored.find((token) => token.tokenHash === hashes[firstIndex])!;
      const loser = stored.find((token) => token.tokenHash === hashes[1 - firstIndex])!;
      assert.ok(winner.usedAt);
      assert.equal(winner.revokedAt, null);
      assert.equal(loser.usedAt, null);
      assert.ok(loser.revokedAt);
      assert.equal((await readSession()).length, 0);

      for (const token of tokens) assert.equal(await reset(server, token, "87654321"), 400);
      assert.equal((await readUser()).passwordHash, user.passwordHash);
      assert.deepEqual(await readTokens(), stored);
    } finally {
      await blocker.query("ROLLBACK");
      blocker.release();
      await Promise.allSettled(pending);
      await db.delete(sessionsTable).where(eq(sessionsTable.sid, sid));
      await db.delete(usersTable).where(eq(usersTable.id, userId));
      await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    }
  });
}

test("recovery token expiring while reset waits for the account lock is rejected", async () => {
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const userId = `recovery-expiry-${crypto.randomUUID()}`;
  const sid = `recovery-session-${crypto.randomUUID()}`;
  const token = crypto.randomBytes(32).toString("hex");
  const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
  const initialHash = await hashPassword("12349876");
  const blocker = await pool.connect();
  let pending: Promise<number> | undefined;
  const readUser = async () => (await db.select().from(usersTable).where(eq(usersTable.id, userId)))[0];
  const readTokens = () => db.select().from(accountRecoveryTokensTable)
    .where(eq(accountRecoveryTokensTable.userId, userId));
  const readSessions = () => db.select().from(sessionsTable).where(eq(sessionsTable.sid, sid));
  try {
    await db.insert(usersTable).values({ id: userId, passwordHash: initialHash, forcePasswordChange: "true" });
    await pool.query(`
      INSERT INTO account_recovery_tokens (user_id, token_hash, expires_at)
      VALUES ($1, $2, clock_timestamp() + interval '1 minute')
    `, [userId, tokenHash]);
    await db.insert(sessionsTable).values({
      sid, sess: { user: { id: userId } }, expire: new Date(Date.now() + 60_000),
    });
    const originalUser = await readUser();
    const originalSessions = await readSessions();
    await blocker.query("BEGIN");
    await blocker.query("SELECT id FROM users WHERE id = $1 FOR NO KEY UPDATE", [userId]);
    const { rows } = await blocker.query("SELECT pg_backend_pid() AS pid");
    pending = reset(server, token, "48261937");
    await waitForBlocked(rows[0].pid, 1);

    // Only shorten the lifetime after PostgreSQL confirms the account-lock wait.
    // Expiry remains later than both request start and transaction start, so
    // comparing against a captured JS Date or PostgreSQL now() would accept it.
    await pool.query(`
      UPDATE account_recovery_tokens
      SET expires_at = clock_timestamp() + interval '200 milliseconds'
      WHERE token_hash = $1
    `, [tokenHash]);
    const deadline = Date.now() + 5_000;
    let expired = false;
    while (Date.now() < deadline) {
      const { rows: tokens } = await pool.query(`
        SELECT expires_at <= clock_timestamp() AS expired
        FROM account_recovery_tokens WHERE token_hash = $1
      `, [tokenHash]);
      if (tokens[0].expired) {
        expired = true;
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    assert.ok(expired, "token must expire by the database clock before releasing the account lock");
    await waitForBlocked(rows[0].pid, 1);
    const expiredTokens = await readTokens();
    assert.equal(expiredTokens.length, 1);
    assert.equal(expiredTokens[0].usedAt, null);
    assert.equal(expiredTokens[0].revokedAt, null);

    await blocker.query("COMMIT");
    assert.equal(await pending, 400, "an expired link must not reset the PIN after the lock wait");
    assert.deepEqual(await readUser(), originalUser, "credentials and forced-change flag stay unchanged");
    assert.deepEqual(await readSessions(), originalSessions, "existing session data and expiry stay unchanged");
    assert.deepEqual(await readTokens(), expiredTokens, "rejected token stays unconsumed and unrevoked");
  } finally {
    await blocker.query("ROLLBACK");
    blocker.release();
    if (pending) await Promise.allSettled([pending]);
    await db.delete(sessionsTable).where(eq(sessionsTable.sid, sid));
    await db.delete(usersTable).where(eq(usersTable.id, userId));
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});

test("replacement issuance can insert while reset waits for its retiring token", async () => {
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const userId = `recovery-issuance-${crypto.randomUUID()}`;
  const sid = `recovery-session-${crypto.randomUUID()}`;
  const token = crypto.randomBytes(32).toString("hex");
  const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
  const replacement = crypto.randomBytes(32).toString("hex");
  const replacementHash = crypto.createHash("sha256").update(replacement).digest("hex");
  const initialHash = await hashPassword("12349876");
  const issuer = await pool.connect();
  let pending: Promise<number> | undefined;
  try {
    await db.insert(usersTable).values({ id: userId, passwordHash: initialHash });
    await db.insert(accountRecoveryTokensTable).values({
      userId, tokenHash, expiresAt: new Date(Date.now() + 60_000),
    });
    await db.insert(sessionsTable).values({
      sid, sess: { user: { id: userId } }, expire: new Date(Date.now() + 60_000),
    });
    await issuer.query("BEGIN");
    await issuer.query("SET LOCAL statement_timeout = '10s'");
    // Execute the real issuance SQL in two controlled steps. Holding its
    // retirement open lets reset acquire the account lock and wait on the
    // token before issuance performs the FK check for the replacement.
    await issuer.query(`
      UPDATE account_recovery_tokens SET revoked_at = clock_timestamp()
      WHERE user_id = $1 AND used_at IS NULL AND revoked_at IS NULL
    `, [userId]);
    const { rows } = await issuer.query("SELECT pg_backend_pid() AS pid");
    pending = reset(server, token, "48261937");
    await waitForBlocked(rows[0].pid, 1);
    await issuer.query(`
      INSERT INTO account_recovery_tokens (user_id, token_hash, expires_at)
      VALUES ($1, $2, clock_timestamp() + interval '1 hour')
    `, [userId, replacementHash]);
    await issuer.query("COMMIT");
    assert.equal(await pending, 400);
    const [unchanged] = await db.select().from(usersTable).where(eq(usersTable.id, userId));
    assert.equal(unchanged.passwordHash, initialHash);
    assert.equal(unchanged.forcePasswordChange, "true");
    assert.equal((await db.select().from(sessionsTable).where(eq(sessionsTable.sid, sid))).length, 1);
    const stored = await db.select().from(accountRecoveryTokensTable)
      .where(eq(accountRecoveryTokensTable.userId, userId));
    assert.ok(stored.find((row) => row.tokenHash === tokenHash)?.revokedAt);
    assert.ok(stored.every((row) => row.usedAt === null));
    assert.equal(stored.find((row) => row.tokenHash === replacementHash)?.revokedAt, null);
    assert.equal(await reset(server, replacement, "93716284"), 200);
    for (const link of [token, replacement]) assert.equal(await reset(server, link, "87654321"), 400);
    const [user] = await db.select().from(usersTable).where(eq(usersTable.id, userId));
    assert.ok(await verifyPassword("93716284", user.passwordHash!));
    assert.equal(user.forcePasswordChange, "false");
    assert.equal((await db.select().from(sessionsTable).where(eq(sessionsTable.sid, sid))).length, 0);
  } finally {
    await issuer.query("ROLLBACK");
    issuer.release();
    if (pending) await Promise.allSettled([pending]);
    await db.delete(sessionsTable).where(eq(sessionsTable.sid, sid));
    await db.delete(usersTable).where(eq(usersTable.id, userId));
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});