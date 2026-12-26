import assert from "node:assert/strict";
import crypto from "node:crypto";
import http from "node:http";
import test, { after, before } from "node:test";
import { eq, inArray, sql } from "drizzle-orm";
import {
  db,
  pool,
  responsiveCareTable,
  sessionsTable,
  staffInvitesTable,
  usersTable,
} from "@workspace/db";
import { close, listen, request as authenticatedRequest } from "../test/authenticated-request";
import { verifyPassword } from "../lib/auth";

const defaultManagerId = `manager-access-default-${crypto.randomUUID()}`;
before(async () => {
  await db.insert(usersTable).values({ id: defaultManagerId, role: "admin" });
});
after(async () => {
  await db.delete(usersTable).where(eq(usersTable.id, defaultManagerId));
});
const request: typeof authenticatedRequest = (server, method, path, role, body, userId) =>
  authenticatedRequest(server, method, path, role, body, userId ?? (role === "admin" ? defaultManagerId : undefined));

test("request helper preserves response status and decodes only JSON content types", async () => {
  const cases = [
    { status: 200, type: "application/json; charset=utf-8", raw: '{"ok":true}', expected: { ok: true } },
    { status: 422, type: "application/problem+json", raw: '{"detail":"Invalid input"}', expected: { detail: "Invalid input" } },
    { status: 500, type: "text/html; charset=utf-8", raw: "<html><body>Route failed</body></html>", expected: "<html><body>Route failed</body></html>" },
    { status: 503, type: "text/plain", raw: "Service unavailable", expected: "Service unavailable" },
    { status: 500, type: undefined, raw: "Unexpected failure", expected: "Unexpected failure" },
    { status: 204, type: "application/json", raw: "", expected: undefined },
  ];
  for (const response of cases) {
    const server = http.createServer((_req, res) => {
      res.statusCode = response.status;
      if (response.type) res.setHeader("content-type", response.type);
      res.end(response.raw);
    });
    await new Promise<void>((resolve) => server.listen(0, resolve));
    try {
      assert.deepEqual(await request(server, "GET", "/", "none"), {
        status: response.status,
        body: response.expected,
      });
    } finally {
      await close(server);
    }
  }
});

test("request helper reports malformed JSON with the original status and response", async () => {
  const server = http.createServer((_req, res) => {
    res.writeHead(502, { "content-type": "application/json" });
    res.end("upstream failed");
  });
  await new Promise<void>((resolve) => server.listen(0, resolve));
  try {
    await assert.rejects(
      request(server, "GET", "/failure", "none"),
      /GET \/failure returned HTTP 502 with invalid JSON \(application\/json\): upstream failed/,
    );
  } finally {
    await close(server);
  }
});

const managerOnlyEndpoints = [
  ["POST", "/auth/invite"],
  ["GET", "/auth/staff"],
  ["POST", "/auth/staff/test-user/reset-pin"],
  ["PATCH", "/auth/staff/test-user/role"],
  ["POST", "/auth/staff/test-user/reset-password"],
  ["GET", "/improvements"],
  ["POST", "/improvements"],
  ["GET", "/improvements/1"],
  ["PATCH", "/improvements/1"],
  ["DELETE", "/improvements/1"],
  ["GET", "/responsive-care"],
  ["POST", "/responsive-care"],
  ["GET", "/responsive-care/1"],
  ["PATCH", "/responsive-care/1"],
  ["DELETE", "/responsive-care/1"],
] as const;

test("every manager-only endpoint returns 401 without authentication and 403 for staff", async () => {
  const server = await listen();
  try {
    for (const [method, path] of managerOnlyEndpoints) {
      assert.equal(
        (await request(server, method, path, "none", {})).status,
        401,
        `${method} ${path} should reject unauthenticated requests`,
      );
      assert.equal(
        (await request(server, method, path, "staff", {})).status,
        403,
        `${method} ${path} should reject staff requests`,
      );
    }
  } finally {
    await close(server);
  }
});

test("managers can use every staff-administration endpoint", async () => {
  const server = await listen();
  const suffix = crypto.randomUUID().replaceAll("-", "").slice(0, 12).toUpperCase();
  const managerId = `manager-access-admin-${suffix}`;
  const staffId = `manager-access-staff-${suffix}`;
  const staffEmail = `manager-access-staff-${suffix.toLowerCase()}@example.test`;
  const inviteEmail = `manager-access-invite-${suffix.toLowerCase()}@example.test`;
  const inviteStaffCode = `MA-${suffix}`;

  try {
    await db
      .insert(usersTable)
      .values({
        id: managerId,
        email: `manager-access-admin-${suffix.toLowerCase()}@example.test`,
        staffCode: `ADM-${suffix}`,
        firstName: "Test",
        lastName: "Manager",
        role: "admin",
      });
    await db.insert(usersTable).values({
      id: staffId,
      email: staffEmail,
      staffCode: `STF-${suffix}`,
      firstName: "Access",
      lastName: "Target",
      role: "staff",
    });

    const invited = await request(
      server,
      "POST",
      "/auth/invite",
      "admin",
      {
        name: "Invited Staff",
        email: inviteEmail,
        staffCode: inviteStaffCode,
      },
      managerId,
    );
    assert.equal(invited.status, 200);
    assert.equal((invited.body as { staffCode: string }).staffCode, inviteStaffCode);

    const listed = await request(
      server,
      "GET",
      "/auth/staff",
      "admin",
      undefined,
      managerId,
    );
    assert.equal(listed.status, 200);
    assert.equal(
      (listed.body as { staff: Array<{ id: string }> }).staff.some(
        (staff) => staff.id === staffId,
      ),
      true,
    );

    assert.equal(
      (
        await request(
          server,
          "POST",
          `/auth/staff/${staffId}/reset-pin`,
          "admin",
          undefined,
          managerId,
        )
      ).status,
      200,
    );
    assert.equal(
      (
        await request(
          server,
          "PATCH",
          `/auth/staff/${staffId}/role`,
          "admin",
          { role: "admin" },
          managerId,
        )
      ).status,
      200,
    );
    assert.equal(
      (
        await request(
          server,
          "POST",
          `/auth/staff/${staffId}/reset-password`,
          "admin",
          undefined,
          managerId,
        )
      ).status,
      200,
    );
  } finally {
    await db
      .delete(staffInvitesTable)
      .where(inArray(staffInvitesTable.email, [inviteEmail, staffEmail]));
    await db.delete(usersTable).where(eq(usersTable.id, staffId));
    await db.delete(usersTable).where(eq(usersTable.id, managerId));
    await close(server);
  }
});


test("replacement reset links rotate pending, used, and expired invitations", async () => {
  const server = await listen();
  const suffix = crypto.randomUUID().replaceAll("-", "").slice(0, 12);
  const managerId = `reset-manager-${suffix}`;
  const staffId = `reset-staff-${suffix}`;
  const email = `reset-${suffix}@example.test`;
  const staffCode = `RST-${suffix}`;
  try {
    await db.insert(usersTable).values([
      { id: managerId, email: `manager-${email}`, role: "admin" },
      { id: staffId, email, staffCode, firstName: "Reset", lastName: "Target", role: "staff" },
    ]);
    const issue = async () => {
      const result = await request(server, "POST", `/auth/staff/${staffId}/reset-password`, "admin", undefined, managerId);
      assert.equal(result.status, 200);
      const body = result.body as { token: string; staffCode: string };
      assert.equal(body.staffCode, staffCode);
      assert.ok(body.token);
      return body.token;
    };
    const verify = (token: string) => request(server, "GET", `/auth/invite/${token}`, "none");
    const accept = (token: string) => request(server, "POST", "/auth/accept-invite", "none", {
      token, name: "Reset Target", password: "48261937",
    });
    const first = await issue();
    const second = await issue();
    assert.notEqual(first, second);
    assert.equal((await verify(first)).status, 404);
    assert.equal((await accept(first)).status, 400);
    assert.equal((await verify(second)).status, 200);
    const accepted = await accept(second);
    assert.equal(accepted.status, 200);
    assert.equal((accepted.body as { user: { id: string } }).user.id, staffId);
    const [user] = await db.select().from(usersTable).where(eq(usersTable.id, staffId));
    assert.ok(await verifyPassword("48261937", user.passwordHash!));
    assert.equal((await accept(second)).status, 400);

    // A consumed onboarding/reset invitation must also be replaceable.
    const third = await issue();
    assert.equal((await verify(second)).status, 404);
    assert.equal((await verify(third)).status, 200);
    await db.update(staffInvitesTable).set({ expiresAt: new Date(0) })
      .where(eq(staffInvitesTable.staffCode, staffCode));
    const fourth = await issue();
    assert.equal((await verify(third)).status, 404);
    assert.equal((await verify(fourth)).status, 200);

    // Concurrent issuances must both succeed without a uniqueness error.
    const concurrent = await Promise.all([issue(), issue()]);
    assert.notEqual(concurrent[0], concurrent[1]);
    const invites = await db.select().from(staffInvitesTable)
      .where(eq(staffInvitesTable.staffCode, staffCode));
    assert.equal(invites.length, 1);
    assert.ok(concurrent.includes(invites[0].token));
    assert.equal(invites[0].usedAt, null);
    assert.equal((await verify(fourth)).status, 404);
    for (const token of concurrent) {
      assert.equal((await verify(token)).status, token === invites[0].token ? 200 : 404);
    }
    assert.equal((await accept(invites[0].token)).status, 200);
  } finally {
    try {
      await db.delete(sessionsTable).where(sql`${sessionsTable.sess}->'user'->>'id' = ${staffId}`);
      await db.delete(staffInvitesTable).where(eq(staffInvitesTable.email, email));
      await db.delete(usersTable).where(inArray(usersTable.id, [staffId, managerId]));
    } finally {
      await close(server);
    }
  }
});

// Wait for real PostgreSQL lock contention, not a timing-based hashing delay.
async function waitForBlockedRequests(pid: number, count: number) {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    const result = await pool.query(`
      WITH RECURSIVE blocked(pid) AS (
        SELECT $1::integer
        UNION
        SELECT a.pid FROM pg_stat_activity a
        JOIN blocked b ON b.pid = ANY(pg_blocking_pids(a.pid))
      )
      SELECT count(*)::integer AS count FROM blocked WHERE pid <> $1
    `, [pid]);
    if (result.rows[0].count >= count) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.fail(`Expected ${count} requests waiting on invitation lock`);
}

for (const selfReset of [false, true]) {
for (const scenario of ["duplicate", "rotation-first", "acceptance-first"] as const) {
  test(`invitation concurrency: ${scenario}, self-reset=${selfReset}`, async () => {
    const server = await listen();
    const suffix = crypto.randomUUID().replaceAll("-", "").slice(0, 12);
    const managerId = `race-manager-${suffix}`;
    const staffId = `race-staff-${suffix}`;
    const email = `race-${suffix}@example.test`;
    const staffCode = `RACE-${suffix}`;
    const token = crypto.randomBytes(32).toString("hex");
    const pending: ReturnType<typeof request>[] = [];
    const blocker = await pool.connect();
    try {
      await db.insert(usersTable).values([
        { id: managerId, email: `manager-${email}`, role: "admin" },
        { id: staffId, email, staffCode, firstName: "Original", role: selfReset ? "admin" : "staff" },
      ]);
      await db.insert(staffInvitesTable).values({
        email, staffCode, token, name: "Original", invitedById: managerId,
        expiresAt: new Date(Date.now() + 60_000),
      });
      await blocker.query("BEGIN");
      await blocker.query('SELECT 1 FROM staff_invites WHERE token = $1 FOR UPDATE', [token]);
      const { rows } = await blocker.query("SELECT pg_backend_pid() AS pid");
      const accept = (password: string, inviteToken = token) =>
        request(server, "POST", "/auth/accept-invite", "none", {
          token: inviteToken, name: password, password,
        });
      const rotate = () => request(server, "POST", `/auth/staff/${staffId}/reset-password`,
        "admin", undefined, selfReset ? staffId : managerId);

      pending.push(scenario === "rotation-first" ? rotate() : accept("WinnerPassword123"));
      await waitForBlockedRequests(rows[0].pid, 1);
      pending.push(scenario === "acceptance-first" ? rotate() : accept("SecondPassword456"));
      await waitForBlockedRequests(rows[0].pid, 2);
      // Both requests are now blocked in PostgreSQL. No claim or credential
      // write may be visible before the controlling transaction releases.
      const [before] = await db.select().from(usersTable).where(eq(usersTable.id, staffId));
      assert.equal(before.passwordHash, null);
      assert.equal(before.firstName, "Original");
      const [unclaimed] = await db.select().from(staffInvitesTable).where(eq(staffInvitesTable.email, email));
      assert.equal(unclaimed.token, token);
      assert.equal(unclaimed.usedAt, null);
      await blocker.query("COMMIT");
      const [first, second] = await Promise.all(pending);
      assert.equal(first.status, 200);
      assert.equal(second.status, scenario === "acceptance-first" ? 200 : 400);
      let [user] = await db.select().from(usersTable).where(eq(usersTable.id, staffId));
      const [invite] = await db.select().from(staffInvitesTable).where(eq(staffInvitesTable.email, email));
      const sessions = await db.select().from(sessionsTable)
        .where(sql`${sessionsTable.sess}->'user'->>'id' = ${staffId}`);
      assert.equal(sessions.length, scenario === "rotation-first" ? 0 : 1);
      if (scenario === "rotation-first") {
        assert.equal(user.passwordHash, null);
        assert.equal(user.firstName, "Original");
      } else {
        assert.ok(await verifyPassword("WinnerPassword123", user.passwordHash!));
        assert.equal(user.firstName, "WinnerPassword123");
      }
      assert.equal((await accept("ReplayPassword789")).status, 400);
      const [afterReplay] = await db.select().from(usersTable).where(eq(usersTable.id, staffId));
      assert.equal(afterReplay.passwordHash, user.passwordHash);
      assert.equal(afterReplay.firstName, user.firstName);
      assert.equal(afterReplay.role, selfReset ? "admin" : "staff");
      if (scenario === "duplicate") {
        assert.ok(invite.usedAt);
      } else {
        const replacement = (scenario === "rotation-first" ? first : second).body as { token: string };
        assert.equal(invite.token, replacement.token);
        assert.equal(invite.usedAt, null);
        assert.equal((await accept("ReplacementPassword789", replacement.token)).status, 200);
        [user] = await db.select().from(usersTable).where(eq(usersTable.id, staffId));
        assert.ok(await verifyPassword("ReplacementPassword789", user.passwordHash!));
      }
    } finally {
      await blocker.query("ROLLBACK");
      blocker.release();
      await Promise.allSettled(pending);
      try {
        await db.delete(sessionsTable).where(sql`${sessionsTable.sess}->'user'->>'id' = ${staffId}`);
        await db.delete(staffInvitesTable).where(eq(staffInvitesTable.email, email));
        await db.delete(usersTable).where(inArray(usersTable.id, [staffId, managerId]));
      } finally {
        await close(server);
      }
    }
  });
}
}

test("failed account update rolls back invitation consumption", async () => {
  const server = await listen();
  const suffix = crypto.randomUUID().replaceAll("-", "").slice(0, 12);
  const email = `rollback-${suffix}@example.test`;
  const staffCode = `RB-${suffix}`;
  const token = crypto.randomBytes(32).toString("hex");
  try {
    // PostgreSQL rejects NUL in text, forcing a real account-write failure
    // after the invitation claim without installing shared database triggers.
    await db.insert(staffInvitesTable).values({
      email, staffCode, token, name: "Rollback",
      expiresAt: new Date(Date.now() + 60_000),
    });
    const accept = (name = "New Staff") => request(server, "POST", "/auth/accept-invite", "none", {
      token, name, password: "OnboardingPassword123",
    });
    assert.equal((await accept("New\u0000 Staff")).status, 500);
    const [invite] = await db.select().from(staffInvitesTable).where(eq(staffInvitesTable.token, token));
    assert.equal(invite.usedAt, null);
    assert.equal((await db.select().from(usersTable).where(eq(usersTable.email, email))).length, 0);
    assert.equal((await accept()).status, 200);
    assert.equal((await accept()).status, 400);
    const [user] = await db.select().from(usersTable).where(eq(usersTable.email, email));
    assert.ok(await verifyPassword("OnboardingPassword123", user.passwordHash!));
  } finally {
    try {
      await db.delete(sessionsTable).where(sql`${sessionsTable.sess}->'user'->>'email' = ${email}`);
      await db.delete(staffInvitesTable).where(eq(staffInvitesTable.email, email));
      await db.delete(usersTable).where(eq(usersTable.email, email));
    } finally {
      await close(server);
    }
  }
});

test("managers can create, list, read, update, and delete responsive care records", async () => {
  const server = await listen();
  let recordId: number | undefined;

  try {
    const created = await request(server, "POST", "/responsive-care", "admin", {
      clientName: "Manager access test client",
      identifiedDate: "2026-09-08",
      requestIdentified: "The client requested a different visit time.",
      raisedBy: "Client",
      triggerType: "Client request",
      actionTaken: "The visit schedule was changed.",
      implementedDate: "2026-09-09",
      differenceMade: "The client receives care at their preferred time.",
      outcomeDirection: "Improved",
      impactAreas: ["Choice"],
      evidenceIds: [],
      status: "Open",
      kloeId: null,
    });
    assert.equal(created.status, 201);
    recordId = (created.body as { id: number }).id;

    const listed = await request(server, "GET", "/responsive-care", "admin");
    assert.equal(listed.status, 200);
    assert.equal(
      (listed.body as Array<{ id: number }>).some((record) => record.id === recordId),
      true,
    );

    const fetched = await request(
      server,
      "GET",
      `/responsive-care/${recordId}`,
      "admin",
    );
    assert.equal(fetched.status, 200);

    const updated = await request(
      server,
      "PATCH",
      `/responsive-care/${recordId}`,
      "admin",
      {
        status: "Monitoring",
        differenceMade: "The revised schedule continues to work well.",
      },
    );
    assert.equal(updated.status, 200);
    assert.equal((updated.body as { status: string }).status, "Monitoring");

    assert.equal(
      (await request(server, "DELETE", `/responsive-care/${recordId}`, "admin"))
        .status,
      204,
    );
    recordId = undefined;
  } finally {
    if (recordId !== undefined) {
      await db
        .delete(responsiveCareTable)
        .where(eq(responsiveCareTable.id, recordId));
    }
    await close(server);
  }
});