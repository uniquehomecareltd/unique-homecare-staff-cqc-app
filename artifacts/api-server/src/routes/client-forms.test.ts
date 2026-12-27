import assert from "node:assert/strict";
import test, { mock } from "node:test";
import express from "express";
import { sql } from "drizzle-orm";
import { db, usersTable, sessionsTable, clientsTable, clientAssignmentsTable } from "@workspace/db";
import router from "./client-forms";
import { authMiddleware } from "../middlewares/authMiddleware";
import { clientFormTemplates } from "../lib/clientFormTemplates";

test("managers complete client forms; assigned carers read only completed shared forms", async () => {
  await db.transaction(async tx => {
    for (const table of ["users", "sessions", "care_clients", "care_client_assignments", "care_client_forms"]) {
      await tx.execute(sql.raw(`CREATE TEMP TABLE "${table}" (LIKE public."${table}" INCLUDING ALL) ON COMMIT DROP`));
    }
    await tx.execute(sql`SET LOCAL search_path TO pg_temp`);
    await tx.insert(usersTable).values([
      { id: "cf-manager", role: "admin", staffCode: "CF-M", firstName: "Synthetic", lastName: "Manager", forcePasswordChange: "false" },
      { id: "cf-carer", role: "staff", staffCode: "CF-C", forcePasswordChange: "false" },
      { id: "cf-other", role: "staff", staffCode: "CF-O", forcePasswordChange: "false" },
    ]);
    const future = new Date(Date.now() + 600_000);
    await tx.insert(sessionsTable).values(["manager", "carer", "other"].map(r => ({ sid: r, expire: future,
      sess: { user: { id: `cf-${r}`, role: r === "manager" ? "admin" : "staff" } } })));
    const [client] = await tx.insert(clientsTable).values({ reference: "SYN-1", name: "Synthetic Client" }).returning();
    await tx.insert(clientAssignmentsTable).values({ clientId: client.id, staffId: "cf-carer" });
    const mocks = [
      mock.method(db, "select", tx.select.bind(tx)), mock.method(db, "insert", tx.insert.bind(tx)),
      mock.method(db, "update", tx.update.bind(tx)),
      mock.method(db, "transaction", async (work: (c: typeof tx) => Promise<unknown>) => tx.transaction(work)),
    ];
    const app = express();
    app.use(express.json(), authMiddleware, router);
    const server = app.listen(0, "127.0.0.1");
    await new Promise<void>(resolve => server.once("listening", resolve));
    const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    async function call(method: string, path: string, sid: string, body?: unknown) {
      const r = await fetch(base + path, { method, headers: { Authorization: `Bearer ${sid}`, "Content-Type": "application/json" },
        ...(body ? { body: JSON.stringify(body) } : {}) });
      return { status: r.status, body: await r.json() as any };
    }
    const p = `/clients/${client.id}/forms`;
    try {
      const list = await call("GET", p, "manager");
      assert.equal(list.body.forms.length, clientFormTemplates.length);
      assert.ok(list.body.forms.every((f: any) => f.status === "not_started"));
      const fresh = await call("GET", `${p}/service_agreement`, "manager");
      assert.equal(fresh.body.answers.cancellationNotice, "72 hours");
      assert.equal((await call("GET", `${p}/nope`, "manager")).status, 404);

      const save = (body: any, sid = "manager", key = "about_me") => call("PUT", `${p}/${key}`, sid, { templateVersion: 1, complete: false, ...body });
      assert.equal((await save({ revision: 0, answers: { name: "Synthetic" } }, "carer")).status, 403);
      assert.equal((await save({ revision: 0, answers: { bogus: "x" } })).status, 400);
      assert.equal((await save({ revision: 0, answers: { dateCompleted: "2026-02-30" } })).status, 400);
      const draft = await save({ revision: 0, answers: { name: "Synthetic", myLife: "Synthetic life" } });
      assert.equal(draft.status, 200); assert.equal(draft.body.status, "draft"); assert.equal(draft.body.revision, 1);
      // Carers cannot see drafts, and stale revisions are rejected.
      assert.equal((await call("GET", `${p}/about_me`, "carer")).status, 404);
      assert.equal((await save({ revision: 0, answers: { name: "Other" } })).status, 409);
      const incomplete = await save({ revision: 1, complete: true, answers: { name: "Synthetic" } });
      assert.equal(incomplete.status, 400); assert.match(incomplete.body.error, /Date completed/);
      const done = await save({ revision: 1, complete: true, answers: { name: "Synthetic", dateCompleted: "2026-11-20", completedBy: "Synthetic self" } });
      assert.equal(done.body.status, "completed"); assert.equal(done.body.completedByName, "Synthetic Manager");

      const carerList = await call("GET", p, "carer");
      assert.equal(carerList.body.canEdit, false);
      assert.deepEqual(carerList.body.forms.map((f: any) => f.key), ["about_me"]);
      assert.equal((await call("GET", `${p}/about_me`, "carer")).body.answers.completedBy, "Synthetic self");
      assert.equal((await call("GET", `${p}/service_agreement`, "carer")).status, 404);
      assert.equal((await call("GET", p, "other")).status, 404);

      // Contracts stay manager-only even when completed.
      const reopened = await save({ revision: 2, answers: { name: "Synthetic edited" } });
      assert.equal(reopened.body.status, "draft");
      assert.ok(reopened.body.history.some((h: any) => h.action === "reopened"));
      assert.deepEqual((await call("GET", p, "carer")).body.forms, []);
    } finally {
      await new Promise<void>((resolve, reject) => server.close(e => e ? reject(e) : resolve()));
      for (const m of mocks) m.mock.restore();
    }
  });
});
