import assert from "node:assert/strict";
import crypto from "node:crypto";
import http from "node:http";
import test from "node:test";
import { eq, inArray, sql } from "drizzle-orm";
import { db, pool, sessionsTable, staffInvitesTable, usersTable } from "@workspace/db";
import app from "../app";
import { hashPassword, verifyPassword, SESSION_COOKIE } from "../lib/auth";

type Reply = { status: number; body: any; cookie?: string };

function send(server: http.Server, method: string, path: string, body?: unknown, cookie?: string): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const address = server.address();
    if (!address || typeof address === "string") return reject(new Error("Server not listening"));
    const payload = body === undefined ? undefined : JSON.stringify(body);
    const req = http.request({
      hostname: "127.0.0.1",
      port: address.port,
      method,
      path: `/api${path}`,
      headers: {
        ...(cookie ? { cookie } : {}),
        ...(payload ? { "content-type": "application/json", "content-length": Buffer.byteLength(payload) } : {}),
      },
    }, (res) => {
      let text = "";
      res.setEncoding("utf8");
      res.on("data", (chunk) => { text += chunk; });
      res.on("end", () => {
        try {
          resolve({
            status: res.statusCode ?? 0,
            body: text ? JSON.parse(text) : undefined,
            cookie: res.headers["set-cookie"]?.find((value) => value.startsWith(`${SESSION_COOKIE}=`))?.split(";")[0],
          });
        } catch (error) { reject(error); }
      });
      res.on("error", reject);
    });
    req.on("error", reject);
    if (payload) req.write(payload);
    req.end();
  });
}

async function listen() {
  const server = http.createServer(app);
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, resolve);
  });
  return server;
}

async function close(server: http.Server) {
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
}

// The first waiter is blocked by the holder; later waiters queue behind the first
// waiter's tuple lock, so count every session in the holder's wait chain.
async function waitForBlocked(pid: number, count: number) {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    const result = await pool.query(
      `WITH RECURSIVE chain(pid) AS (
         SELECT pid FROM pg_stat_activity WHERE $1::integer = ANY(pg_blocking_pids(pid))
         UNION
         SELECT a.pid FROM pg_stat_activity a JOIN chain c ON c.pid = ANY(pg_blocking_pids(a.pid))
       ) SELECT count(*)::integer AS count FROM chain`,
      [pid],
    );
    if (result.rows[0].count >= count) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.fail(`Expected ${count} request(s) to wait for the invite row lock`);
}

const PASSWORD = "ManagerPin9876";

async function setup(server: http.Server) {
  const suffix = crypto.randomUUID().replaceAll("-", "");
  const ids = [`cancel-mgr-${suffix}`, `cancel-staff-${suffix}`];
  const codes = [`CM-${suffix.slice(0, 12)}`.toUpperCase(), `CS-${suffix.slice(0, 12)}`.toUpperCase()];
  const emails = [`cancel-mgr-${suffix}@example.test`, `cancel-staff-${suffix}@example.test`];
  const passwordHash = await hashPassword(PASSWORD);
  await db.insert(usersTable).values(ids.map((id, index) => ({
    id, email: emails[index], staffCode: codes[index], firstName: "Cancel", lastName: "Test",
    passwordHash, forcePasswordChange: "false", role: index === 0 ? "admin" : "staff",
  })));
  const login = async (staffCode: string) => {
    const response = await send(server, "POST", "/auth/login", { staffCode, password: PASSWORD });
    assert.equal(response.status, 200);
    return response.cookie!;
  };
  return { suffix, ids, codes, emails, passwordHash, manager: await login(codes[0]), staff: await login(codes[1]) };
}

async function cleanup(ids: string[], emails: string[]) {
  const created = await db.select({ id: usersTable.id }).from(usersTable).where(inArray(usersTable.email, emails));
  const allIds = [...new Set([...ids, ...created.map((row) => row.id)])];
  await db.delete(sessionsTable).where(inArray(sql`${sessionsTable.sess}->'user'->>'id'`, allIds));
  await db.delete(staffInvitesTable).where(inArray(staffInvitesTable.email, emails));
  await db.delete(usersTable).where(inArray(usersTable.id, allIds));
}

test("managers cancel unused invites; links stop working, history and accounts remain", async () => {
  const server = await listen();
  const ctx = await setup(server);
  const inviteEmail = `cancel-new-${ctx.suffix}@example.test`;
  const emails = [...ctx.emails, inviteEmail];
  try {
    const created = await send(server, "POST", "/auth/invite",
      { name: "New Starter", email: inviteEmail, staffCode: `CN-${ctx.suffix.slice(0, 12)}` }, ctx.manager);
    assert.equal(created.status, 200);
    const token: string = created.body.token;
    const [invite] = await db.select().from(staffInvitesTable).where(eq(staffInvitesTable.token, token));

    assert.equal((await send(server, "POST", `/auth/invites/${invite.id}/cancel`, undefined, ctx.staff)).status, 403);
    assert.equal((await send(server, "POST", `/auth/invites/${invite.id}/cancel`)).status, 401);
    assert.equal((await send(server, "POST", "/auth/invites/does-not-exist/cancel", undefined, ctx.manager)).status, 404);
    assert.equal((await db.select().from(staffInvitesTable).where(eq(staffInvitesTable.id, invite.id)))[0].cancelledAt, null,
      "refused requests must not change the invite");

    const cancelled = await send(server, "POST", `/auth/invites/${invite.id}/cancel`, undefined, ctx.manager);
    assert.equal(cancelled.status, 200);
    assert.equal(cancelled.body.id, invite.id);
    const [kept] = await db.select().from(staffInvitesTable).where(eq(staffInvitesTable.id, invite.id));
    assert.ok(kept, "the invite row is retained for history");
    assert.ok(kept.cancelledAt);
    assert.equal(kept.cancelledById, ctx.ids[0]);
    assert.equal(kept.usedAt, null);
    assert.equal(kept.token, token);

    const list = await send(server, "GET", "/auth/staff", undefined, ctx.manager);
    assert.equal(list.body.invites.some((row: { id: string }) => row.id === invite.id), false);
    assert.equal((await send(server, "GET", `/auth/invite/${token}`)).status, 404);
    assert.equal((await send(server, "POST", "/auth/accept-invite", { token, name: "New Starter", password: "LongPin12345" })).status, 400);
    assert.equal((await db.select().from(usersTable).where(eq(usersTable.email, inviteEmail))).length, 0);
    assert.equal((await send(server, "POST", `/auth/invites/${invite.id}/cancel`, undefined, ctx.manager)).status, 409);

    // Cancelling a reset link for an existing account retires only the link.
    const reset = await send(server, "POST", `/auth/staff/${ctx.ids[1]}/reset-password`, undefined, ctx.manager);
    assert.equal(reset.status, 200);
    const [resetInvite] = await db.select().from(staffInvitesTable).where(eq(staffInvitesTable.token, reset.body.token));
    assert.equal((await send(server, "POST", `/auth/invites/${resetInvite.id}/cancel`, undefined, ctx.manager)).status, 200);
    assert.equal((await send(server, "POST", "/auth/accept-invite",
      { token: reset.body.token, name: "Cancel Test", password: "Different9876" })).status, 400);
    const [account] = await db.select().from(usersTable).where(eq(usersTable.id, ctx.ids[1]));
    assert.equal(account.passwordHash, ctx.passwordHash);
    assert.equal(account.archivedAt, null);
    assert.equal((await send(server, "POST", "/auth/login", { staffCode: ctx.codes[1], password: PASSWORD })).status, 200);
    assert.equal((await send(server, "GET", "/auth/user", undefined, ctx.staff)).body.user.id, ctx.ids[1]);

    // An explicit new reset link replaces the cancelled one and works again.
    const reissued = await send(server, "POST", `/auth/staff/${ctx.ids[1]}/reset-password`, undefined, ctx.manager);
    assert.equal((await send(server, "GET", `/auth/invite/${reissued.body.token}`)).status, 200);
    assert.equal((await send(server, "POST", "/auth/accept-invite",
      { token: reissued.body.token, name: "Cancel Test", password: "Different9876" })).status, 200);
    assert.equal((await send(server, "POST", `/auth/invites/${resetInvite.id}/cancel`, undefined, ctx.manager)).status, 409,
      "an accepted link cannot be cancelled");
    const [updated] = await db.select().from(usersTable).where(eq(usersTable.id, ctx.ids[1]));
    assert.ok(await verifyPassword("Different9876", updated.passwordHash!));
  } finally {
    try { await cleanup(ctx.ids, emails); } finally { await close(server); }
  }
});

for (const first of ["accept", "cancel"] as const) {
  test(`concurrent acceptance and cancellation have exactly one winner: ${first} first`, async () => {
    const server = await listen();
    const ctx = await setup(server);
    const inviteEmail = `cancel-race-${ctx.suffix}@example.test`;
    const emails = [...ctx.emails, inviteEmail];
    const blocker = await pool.connect();
    const pending: Promise<number>[] = [];
    try {
      const created = await send(server, "POST", "/auth/invite",
        { name: "Race Starter", email: inviteEmail, staffCode: `CR-${ctx.suffix.slice(0, 12)}` }, ctx.manager);
      assert.equal(created.status, 200);
      const token: string = created.body.token;
      const [invite] = await db.select().from(staffInvitesTable).where(eq(staffInvitesTable.token, token));

      await blocker.query("BEGIN");
      await blocker.query("SELECT id FROM staff_invites WHERE id = $1 FOR UPDATE", [invite.id]);
      const { rows } = await blocker.query("SELECT pg_backend_pid() AS pid");
      const accept = () => send(server, "POST", "/auth/accept-invite", { token, name: "Race Starter", password: "RacePin12345" })
        .then((reply) => reply.status);
      const cancel = () => send(server, "POST", `/auth/invites/${invite.id}/cancel`, undefined, ctx.manager)
        .then((reply) => reply.status);
      const order = first === "accept" ? [accept, cancel] : [cancel, accept];
      pending.push(order[0]());
      await waitForBlocked(rows[0].pid, 1);
      pending.push(order[1]());
      await waitForBlocked(rows[0].pid, 2);
      await blocker.query("COMMIT");

      const [firstStatus, secondStatus] = await Promise.all(pending);
      const [row] = await db.select().from(staffInvitesTable).where(eq(staffInvitesTable.id, invite.id));
      const accounts = await db.select().from(usersTable).where(eq(usersTable.email, inviteEmail));
      if (first === "accept") {
        assert.deepEqual([firstStatus, secondStatus], [200, 409]);
        assert.ok(row.usedAt);
        assert.equal(row.cancelledAt, null);
        assert.equal(accounts.length, 1);
      } else {
        assert.deepEqual([firstStatus, secondStatus], [200, 400]);
        assert.ok(row.cancelledAt);
        assert.equal(row.usedAt, null);
        assert.equal(accounts.length, 0);
      }
    } finally {
      await blocker.query("ROLLBACK").catch(() => undefined);
      blocker.release();
      await Promise.allSettled(pending);
      try { await cleanup(ctx.ids, emails); } finally { await close(server); }
    }
  });
}
