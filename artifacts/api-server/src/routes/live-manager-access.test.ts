import assert from "node:assert/strict";
import crypto from "node:crypto";
import http from "node:http";
import test from "node:test";
import type { Request, Response } from "express";
import { eq, inArray } from "drizzle-orm";
import { db, improvementsTable, pool, responsiveCareTable, sessionsTable, staffInvitesTable, usersTable } from "@workspace/db";
import app from "../app";
import { hashPassword, SESSION_COOKIE } from "../lib/auth";
import { managerTransaction } from "../middlewares/managerOnly";

type Reply = { status: number; body: any; cookie?: string };

function send(
  server: http.Server,
  method: string,
  path: string,
  body?: unknown,
  cookie?: string,
): Promise<Reply> {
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

async function waitForBlockedRequest(pid: number) {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    const result = await pool.query(
      "SELECT count(*)::integer AS count FROM pg_stat_activity WHERE $1::integer = ANY(pg_blocking_pids(pid))",
      [pid],
    );
    if (result.rows[0].count > 0) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.fail("Expected manager operation to wait for the actor's row lock");
}

test("persisted manager sessions lose all manager capabilities immediately after DB or UI demotion", async () => {
  const server = await listen();
  const suffix = crypto.randomUUID().replaceAll("-", "");
  const ids = [`live-admin-${suffix}`, `live-peer-${suffix}`, `live-target-${suffix}`];
  const codes = ids.map((_, index) => `LM${index}-${suffix.slice(0, 14)}`.toUpperCase());
  const emails = ids.map((_, index) => `live-${index}-${suffix}@example.test`);
  const invitedEmail = `live-invite-${suffix}@example.test`;
  const password = "ManagerPin9876";
  const initialHash = await hashPassword(password);
  try {
    await db.insert(usersTable).values(ids.map((id, index) => ({
      id, email: emails[index], staffCode: codes[index], firstName: "Live",
      lastName: "Session", passwordHash: initialHash, forcePasswordChange: "false",
      role: index === 2 ? "staff" : "admin",
    })));
    const login = async (index: number) => {
      const response = await send(server, "POST", "/auth/login", { staffCode: codes[index], password });
      assert.equal(response.status, 200);
      assert.ok(response.cookie?.startsWith(`${SESSION_COOKIE}=`), "login must issue a persisted session cookie");
      const [session] = await db.select().from(sessionsTable)
        .where(eq(sessionsTable.sid, response.cookie!.slice(`${SESSION_COOKIE}=`.length)));
      assert.ok(session, "session must be persisted in the database");
      return response.cookie!;
    };
    const actor = await login(0);
    const peer = await login(1);
    const staff = await login(2);
    assert.equal((await send(server, "GET", "/auth/staff", undefined, actor)).status, 200);
    assert.equal((await send(server, "GET", "/auth/staff", undefined, peer)).status, 200);
    assert.equal((await send(server, "GET", "/auth/staff", undefined, staff)).status, 403);

    const verifyDenied = async (cookie: string, tag: string) => {
      const operations = [
        ["PATCH", `/auth/staff/${ids[2]}/role`, { role: "admin" }],
        ["POST", `/auth/staff/${ids[2]}/reset-pin`, undefined],
        ["POST", `/auth/staff/${ids[2]}/reset-password`, undefined],
        ["POST", "/auth/invite", { name: "Unauthorized Invite", email: invitedEmail, staffCode: `LI-${suffix.slice(0, 14)}` }],
        ["GET", "/auth/staff", undefined],
        ["GET", "/responsive-care", undefined],
        ["POST", "/responsive-care", { clientName: "Unauthorized care record" }],
        ["GET", "/improvements", undefined],
        ["POST", "/improvements", { title: "Unauthorized improvement" }],
      ] as const;
      for (const [method, path, body] of operations) {
        assert.equal((await send(server, method, path, body, cookie)).status, 403, `${tag}: ${method} ${path}`);
      }
      const [target] = await db.select().from(usersTable).where(eq(usersTable.id, ids[2]));
      assert.equal(target.role, "staff");
      assert.equal(target.passwordHash, initialHash);
      assert.equal(target.forcePasswordChange, "false");
      assert.equal((await db.select().from(staffInvitesTable).where(eq(staffInvitesTable.email, invitedEmail))).length, 0);
      assert.equal((await db.select().from(staffInvitesTable).where(eq(staffInvitesTable.email, emails[2]))).length, 0);
      assert.equal((await db.select().from(responsiveCareTable)
        .where(eq(responsiveCareTable.clientName, "Unauthorized care record"))).length, 0);
      assert.equal((await db.select().from(improvementsTable)
        .where(eq(improvementsTable.title, "Unauthorized improvement"))).length, 0);
    };

    await db.update(usersTable).set({ role: "staff" }).where(eq(usersTable.id, ids[0]));
    // The cookie still contains the old admin role; it must no longer authorize.
    assert.equal((await send(server, "GET", "/auth/user", undefined, actor)).body.user.role, "staff");
    await verifyDenied(actor, "direct DB demotion");
    assert.equal((await send(server, "PATCH", `/auth/staff/${ids[1]}/role`, { role: "staff" }, actor)).status, 403);
    assert.equal((await send(server, "PATCH", `/auth/staff/${ids[1]}/role`, { role: "staff" }, staff)).status, 403);
    assert.equal((await send(server, "PATCH", `/auth/staff/${ids[1]}/role`, { role: "staff" }, peer)).status, 400,
      "a manager cannot demote themselves");
    // A separate manager uses exactly the role endpoint used by the UI.
    const promoted = await send(server, "PATCH", `/auth/staff/${ids[0]}/role`, { role: "admin" }, peer);
    assert.equal(promoted.status, 200);
    const demoted = await send(server, "PATCH", `/auth/staff/${ids[0]}/role`, { role: "staff" }, peer);
    assert.equal(demoted.status, 200);
    await verifyDenied(actor, "role API demotion");
    assert.equal((await send(server, "GET", "/auth/staff", undefined, peer)).status, 200);
    const reloggedStaff = await login(0);
    assert.equal((await send(server, "GET", "/auth/staff", undefined, reloggedStaff)).status, 403);
    assert.equal((await send(server, "GET", "/auth/staff", undefined, await login(1))).status, 200);
  } finally {
    try {
      await db.delete(sessionsTable).where(inArray(sessionsTable.sid,
        (await db.select().from(sessionsTable)).filter((row) =>
          ids.includes((row.sess as { user?: { id?: string } }).user?.id ?? "")).map((row) => row.sid)));
      await db.delete(staffInvitesTable).where(inArray(staffInvitesTable.email, [...emails, invitedEmail]));
      await db.delete(usersTable).where(inArray(usersTable.id, ids));
    } finally { await close(server); }
  }
});

test("manager mutations wait for a concurrent demotion and do not commit after it", async () => {
  const server = await listen();
  const suffix = crypto.randomUUID().replaceAll("-", "");
  const actorId = `locked-manager-${suffix}`;
  const targetId = `locked-target-${suffix}`;
  const actorCode = `LOCK-${suffix.slice(0, 12)}`;
  const targetCode = `TARGET-${suffix.slice(0, 12)}`;
  const targetEmail = `locked-target-${suffix}@example.test`;
  const invitedEmail = `locked-invite-${suffix}@example.test`;
  const hash = await hashPassword("LockPin9876");
  const blocker = await pool.connect();
  try {
    await db.insert(usersTable).values([
      { id: actorId, staffCode: actorCode, email: `locked-manager-${suffix}@example.test`, passwordHash: hash, role: "admin" },
      { id: targetId, staffCode: targetCode, email: targetEmail, passwordHash: hash, role: "staff", forcePasswordChange: "false" },
    ]);
    const login = await send(server, "POST", "/auth/login", { staffCode: actorCode, password: "LockPin9876" });
    assert.equal(login.status, 200);
    assert.ok(login.cookie);
    const operations = [
      ["PATCH", `/auth/staff/${targetId}/role`, { role: "admin" }],
      ["PATCH", `/auth/staff/${targetId}/visit-mentor`, { isVisitMentor: true }],
      ["POST", `/auth/staff/${targetId}/reset-pin`, undefined],
      ["POST", `/auth/staff/${targetId}/reset-password`, undefined],
      ["POST", "/auth/invite", { name: "Locked invite", email: invitedEmail, staffCode: `LK-${suffix.slice(0, 12)}` }],
    ] as const;
    for (const [method, path, body] of operations) {
      await blocker.query("BEGIN");
      let pending: Promise<Reply> | undefined;
      try {
        await blocker.query("UPDATE users SET role = 'staff' WHERE id = $1", [actorId]);
        const { rows } = await blocker.query("SELECT pg_backend_pid() AS pid");
        pending = send(server, method, path, body, login.cookie);
        await waitForBlockedRequest(rows[0].pid);
        await blocker.query("COMMIT");
        assert.equal((await pending).status, 403, `${method} ${path} after concurrent demotion`);
      } finally {
        await blocker.query("ROLLBACK");
        if (pending) await Promise.allSettled([pending]);
      }
      const [target] = await db.select().from(usersTable).where(eq(usersTable.id, targetId));
      assert.equal(target.role, "staff");
      assert.equal(target.isVisitMentor, false);
      assert.equal(target.passwordHash, hash);
      assert.equal(target.forcePasswordChange, "false");
      assert.equal((await db.select().from(staffInvitesTable).where(inArray(staffInvitesTable.email, [targetEmail, invitedEmail]))).length, 0);
      await db.update(usersTable).set({ role: "admin" }).where(eq(usersTable.id, actorId));
    }
  } finally {
    await blocker.query("ROLLBACK");
    blocker.release();
    try {
      const rows = await db.select().from(sessionsTable);
      const sids = rows.filter((row) => (row.sess as { user?: { id?: string } }).user?.id === actorId).map((row) => row.sid);
      if (sids.length) await db.delete(sessionsTable).where(inArray(sessionsTable.sid, sids));
      await db.delete(staffInvitesTable).where(inArray(staffInvitesTable.email, [targetEmail, invitedEmail]));
      await db.delete(usersTable).where(inArray(usersTable.id, [actorId, targetId]));
    } finally { await close(server); }
  }
});

// Hold the lowest ID so both requests reach their locking query before release.
// Start the higher-ID actor first: actor-first locking would hold its own row
// while waiting on the lower row, creating a cycle once the blocker releases.
test("reciprocal staff updates serialize without deadlocks or stale authorization", { timeout: 30_000 }, async () => {
  const server = await listen();
  const suffix = crypto.randomUUID().replaceAll("-", "");
  const ids = [`reciprocal-a-${suffix}`, `reciprocal-b-${suffix}`];
  const codes = ids.map((_, index) => `RC${index}-${suffix.slice(0, 12)}`);
  const blocker = await pool.connect();
  let pending: Promise<Reply>[] = [];
  try {
    const hash = await hashPassword("Reciprocal9876");
    await db.insert(usersTable).values(ids.map((id, index) => ({
      id, staffCode: codes[index], role: "admin", passwordHash: hash,
    })));
    const cookies = await Promise.all(codes.map(async (staffCode) => {
      const login = await send(server, "POST", "/auth/login", { staffCode, password: "Reciprocal9876" });
      assert.equal(login.status, 200);
      assert.ok(login.cookie);
      return login.cookie;
    }));
    const operations = {
      role: { path: "role", body: { role: "staff" } },
      mentor: { path: "visit-mentor", body: { isVisitMentor: true } },
      pin: { path: "reset-pin", body: undefined },
    };
    for (const kinds of [
      ["role", "role"], ["mentor", "mentor"], ["role", "mentor"],
      ["mentor", "role"], ["pin", "pin"],
    ] as const) {
      await db.update(usersTable).set({
        role: "admin", isVisitMentor: false, passwordHash: hash, forcePasswordChange: "false",
      }).where(inArray(usersTable.id, ids));
      await blocker.query("BEGIN");
      try {
        await blocker.query("SELECT id FROM users WHERE id = $1 FOR UPDATE", [ids[0]]);
        const { rows: [{ pid }] } = await blocker.query("SELECT pg_backend_pid() AS pid");
        const start = (actor: number) => {
          const op = operations[kinds[actor]];
          return send(server, kinds[actor] === "pin" ? "POST" : "PATCH",
            `/auth/staff/${ids[1 - actor]}/${op.path}`, op.body, cookies[actor]);
        };
        pending = [start(1)];
        await waitForBlockedRequest(pid);
        pending.push(start(0));
        const deadline = Date.now() + 10_000;
        let bothBlocked = false;
        while (Date.now() < deadline) {
          const { rows } = await pool.query(`
            WITH RECURSIVE blocked(pid) AS (
              SELECT pid FROM pg_stat_activity WHERE $1::integer = ANY(pg_blocking_pids(pid))
              UNION
              SELECT a.pid FROM pg_stat_activity a JOIN blocked b
                ON b.pid = ANY(pg_blocking_pids(a.pid))
            ) SELECT count(*)::integer AS count FROM blocked`, [pid]);
          if (rows[0].count >= 2) { bothBlocked = true; break; }
          await new Promise((resolve) => setTimeout(resolve, 20));
        }
        assert.ok(bothBlocked, "both requests must be waiting before releasing the row");
        await blocker.query("COMMIT");
        const [high, low] = await Promise.all(pending);
        const replies = [low, high];
        const users = await db.select().from(usersTable).where(inArray(usersTable.id, ids));
        if (kinds[0] === "role" && kinds[1] === "role") {
          assert.deepEqual(replies.map((r) => r.status).sort(), [200, 403]);
        } else {
          assert.ok(replies.every((r) => r.status === 200 || r.status === 403));
          assert.ok(replies.some((r) => r.status === 200));
        }
        for (let actor = 0; actor < 2; actor++) {
          const target = users.find((u) => u.id === ids[1 - actor])!;
          const actorRow = users.find((u) => u.id === ids[actor])!;
          const succeeded = replies[actor].status === 200;
          if (!succeeded) assert.equal(actorRow.role, "staff", "only a live demotion may deny a request");
          if (kinds[actor] === "role") assert.equal(target.role, succeeded ? "staff" : "admin");
          if (kinds[actor] === "mentor") assert.equal(target.isVisitMentor, succeeded);
          if (kinds[actor] === "pin") {
            assert.equal(target.forcePasswordChange, "true");
            assert.notEqual(target.passwordHash, hash);
          }
        }
      } finally {
        await blocker.query("ROLLBACK");
        await Promise.allSettled(pending);
        pending = [];
      }
    }

    await db.update(usersTable).set({ role: "admin", isVisitMentor: false })
      .where(inArray(usersTable.id, ids));
    const before = await db.select().from(usersTable).where(inArray(usersTable.id, ids)).orderBy(usersTable.id);
    await assert.rejects(managerTransaction(
      { user: { id: ids[0] } } as Request,
      {} as Response,
      async (tx) => {
        await tx.update(usersTable).set({ role: "staff", isVisitMentor: true })
          .where(eq(usersTable.id, ids[1]));
        // A genuine database error after a write must roll back that write.
        await tx.insert(usersTable).values({ id: ids[0] });
      },
      [ids[1]],
    ));
    assert.deepEqual(
      await db.select().from(usersTable).where(inArray(usersTable.id, ids)).orderBy(usersTable.id),
      before,
      "failed transactions must leave every field unchanged",
    );
  } finally {
    await blocker.query("ROLLBACK");
    blocker.release();
    await Promise.allSettled(pending);
    const sessions = await db.select().from(sessionsTable);
    const sids = sessions.filter((row) => ids.includes(
      (row.sess as { user?: { id?: string } }).user?.id ?? "",
    )).map((row) => row.sid);
    if (sids.length) await db.delete(sessionsTable).where(inArray(sessionsTable.sid, sids));
    await db.delete(usersTable).where(inArray(usersTable.id, ids));
    await close(server);
  }
});