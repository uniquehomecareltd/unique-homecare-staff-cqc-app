import assert from "node:assert/strict";
import test, { mock } from "node:test";
import express from "express";
import { sql, eq } from "drizzle-orm";
import { db, usersTable, sessionsTable, staffInvitesTable, accountRecoveryTokensTable, clientsTable, clientAssignmentsTable, personnelTable, personnelItemsTable } from "@workspace/db";
import router from "./auth";
import { authMiddleware } from "../middlewares/authMiddleware";
import { hashPassword } from "../lib/auth";

test("archiving revokes access, retains accounts, excludes leavers and allows restoration", async () => {
  await db.transaction(async tx => {
    for (const table of ["users", "sessions", "staff_invites", "account_recovery_tokens", "care_clients", "care_client_assignments", "personnel", "personnel_items"]) {
      await tx.execute(sql.raw(`CREATE TEMP TABLE "${table}" (LIKE public."${table}" INCLUDING ALL) ON COMMIT DROP`));
    }
    await tx.execute(sql`SET LOCAL search_path TO pg_temp`);
    const hash = await hashPassword("123456");
    await tx.insert(usersTable).values([
      { id: "archive-manager", role: "admin", staffCode: "TEST-M", passwordHash: hash, forcePasswordChange: "false" },
      { id: "archive-staff", role: "staff", staffCode: "TEST-S", email: "synthetic@example.invalid", passwordHash: hash, forcePasswordChange: "false", isVisitMentor: true },
    ]);
    const future = new Date(Date.now() + 600_000);
    await tx.insert(sessionsTable).values(["manager", "staff"].map(role => ({
      sid: role, expire: future, sess: { user: { id: `archive-${role}`, role: role === "manager" ? "admin" : "staff" } },
    })));
    await tx.insert(staffInvitesTable).values({ email: "synthetic@example.invalid", name: "Synthetic", staffCode: "TEST-S", token: "retired-invite", expiresAt: future });
    await tx.insert(accountRecoveryTokensTable).values({ userId: "archive-staff", tokenHash: "synthetic-hash", expiresAt: future });
    const [client] = await tx.insert(clientsTable).values({ reference: "HANDOVER-1", name: "Synthetic Client" }).returning();
    await tx.insert(clientAssignmentsTable).values({ clientId: client.id, staffId: "archive-staff" });
    const [file] = await tx.insert(personnelTable).values({ requestId: "employee:archive-staff", userId: "archive-staff", name: "Synthetic", email: "", roleApplied: "Care staff", stage: "employee" }).returning();
    await tx.insert(personnelItemsTable).values([
      { personId: file.id, requestId: "h1", title: "Training", category: "training", status: "missing" },
      { personId: file.id, requestId: "h2", title: "DBS", category: "dbs", status: "verified", expiryDate: "2000-01-01" },
      { personId: file.id, requestId: "h3", title: "Identity", category: "identity", status: "verified" },
      { personId: file.id, requestId: "h4", title: "Old", category: "policy", status: "missing", archived: true },
    ]);
    const mocks = [
      mock.method(db, "select", tx.select.bind(tx)),
      mock.method(db, "insert", tx.insert.bind(tx)),
      mock.method(db, "update", tx.update.bind(tx)),
      mock.method(db, "delete", tx.delete.bind(tx)),
      mock.method(db, "transaction", async (work: (connection: typeof tx) => Promise<unknown>) => tx.transaction(work)),
    ];
    const app = express();
    app.use(express.json(), authMiddleware, router);
    const server = app.listen(0, "127.0.0.1");
    await new Promise<void>(resolve => server.once("listening", resolve));
    const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    async function call(path: string, sid = "manager", body?: unknown, method = body ? "PATCH" : "GET") {
      const response = await fetch(base + path, { method, headers: { Authorization: `Bearer ${sid}`, "Content-Type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
      return { status: response.status, body: await response.json() as any };
    }
    try {
      const path = "/auth/staff/archive-staff/archive";
      assert.equal((await call(path, "staff", { archived: true })).status, 403);
      assert.equal((await call("/auth/staff/archive-manager/archive", "manager", { archived: true })).status, 400);
      assert.equal((await call(path, "manager", { archived: "yes" })).status, 400);
      assert.equal((await call(path, "manager", { archived: true })).status, 200);
      assert.equal((await call(path, "manager", { archived: true })).status, 200);
      const [kept] = await tx.select().from(usersTable).where(eq(usersTable.id, "archive-staff"));
      // Archiving keeps responsibilities; the read-only handover checklist still reports them.
      assert.equal((await call("/auth/staff/archive-staff/handover", "staff")).status, 401);
      assert.equal((await call("/auth/staff/missing/handover")).status, 404);
      const handover = (await call("/auth/staff/archive-staff/handover")).body;
      assert.ok(handover.archivedAt);
      assert.deepEqual(handover.clients.map((c: { name: string }) => c.name), ["Synthetic Client"]);
      assert.deepEqual(handover.paperwork.outstanding.map((i: { title: string }) => i.title), ["Training"]);
      assert.deepEqual(handover.paperwork.expired.map((i: { title: string }) => i.title), ["DBS"]);
      assert.equal((await tx.select().from(clientAssignmentsTable)).length, 1);
      assert.ok(kept.archivedAt); assert.equal(kept.passwordHash, hash); assert.equal(kept.isVisitMentor, false);
      assert.equal((await call("/auth/user", "staff")).body.user, null);
      assert.equal((await call("/auth/login", "", { staffCode: "TEST-S", password: "123456" }, "POST")).status, 401);
      assert.equal((await call("/auth/staff")).body.staff.length, 1);
      assert.equal((await call("/auth/staff?includeArchived=true")).body.staff.length, 2);
      assert.ok((await tx.select().from(staffInvitesTable))[0].usedAt);
      assert.ok((await tx.select().from(accountRecoveryTokensTable))[0].revokedAt);
      // A late session created after archive is still rejected by the live gate.
      await tx.insert(sessionsTable).values({ sid: "late", expire: future, sess: { user: { id: "archive-staff", role: "staff" } } });
      assert.equal((await call("/auth/user", "late")).body.user, null);
      assert.equal((await call(path, "manager", { archived: false })).status, 200);
      assert.equal((await call("/auth/login", "", { staffCode: "TEST-S", password: "123456" }, "POST")).status, 200);
      assert.equal((await call("/auth/user", "staff")).body.user, null);
      assert.equal((await call("/auth/staff")).body.staff.length, 2);
      assert.equal((await tx.select().from(usersTable)).length, 2);
    } finally {
      await new Promise<void>((resolve, reject) => server.close(e => e ? reject(e) : resolve()));
      for (const m of mocks) m.mock.restore();
    }
  });
});
