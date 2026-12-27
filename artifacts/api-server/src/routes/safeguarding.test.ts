import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { mock } from "node:test";
import express from "express";
import { sql } from "drizzle-orm";
import { db, usersTable, sessionsTable } from "@workspace/db";
import router from "./safeguarding";
import { authMiddleware } from "../middlewares/authMiddleware";
import { safeguardingFileStore, personnelScanner } from "../lib/personnelFiles";
import { isPersonnelObjectPath } from "../lib/objectStorage";

const PDF = Buffer.from("%PDF-1.4 synthetic safeguarding evidence");

test("staff can raise concerns and attach files; only managers read incidents and documents", async () => {
  await db.transaction(async tx => {
    for (const table of ["users", "sessions", "safeguarding_incidents", "safeguarding_documents"]) {
      await tx.execute(sql.raw(`CREATE TEMP TABLE "${table}" (LIKE public."${table}" INCLUDING ALL) ON COMMIT DROP`));
    }
    await tx.execute(sql`SET LOCAL search_path TO pg_temp`);
    await tx.insert(usersTable).values([
      { id: "sg-manager", role: "admin", staffCode: "SG-M", firstName: "Synthetic", lastName: "Manager", forcePasswordChange: "false" },
      { id: "sg-staff", role: "staff", staffCode: "SG-S", firstName: "Synthetic", lastName: "Carer", forcePasswordChange: "false" },
      { id: "sg-other", role: "staff", staffCode: "SG-O", forcePasswordChange: "false" },
    ]);
    const future = new Date(Date.now() + 600_000);
    await tx.insert(sessionsTable).values(["manager", "staff", "other"].map(r => ({ sid: r, expire: future,
      sess: { user: { id: `sg-${r}`, role: r === "manager" ? "admin" : "staff" } } })));
    const removed: string[] = [];
    const mocks = [
      mock.method(db, "select", tx.select.bind(tx)), mock.method(db, "insert", tx.insert.bind(tx)),
      mock.method(db, "update", tx.update.bind(tx)), mock.method(db, "delete", tx.delete.bind(tx)),
      mock.method(db, "transaction", async (work: (c: typeof tx) => Promise<unknown>) => tx.transaction(work)),
      mock.method(safeguardingFileStore, "uploadUrl", async (id: string) => `https://storage.invalid/${id}`),
      mock.method(safeguardingFileStore, "read", async () => ({ bytes: PDF, generation: "1" })),
      mock.method(safeguardingFileStore, "unchanged", async () => true),
      mock.method(safeguardingFileStore, "remove", async (id: string) => { removed.push(id); }),
      mock.method(personnelScanner, "scan", async () => "clean"),
    ];
    const app = express();
    app.use(express.json(), authMiddleware, router);
    const server = app.listen(0, "127.0.0.1");
    await new Promise<void>(resolve => server.once("listening", resolve));
    const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    async function call(method: string, path: string, sid: string, body?: unknown) {
      const r = await fetch(base + path, { method, headers: { Authorization: `Bearer ${sid}`, "Content-Type": "application/json" },
        ...(body ? { body: JSON.stringify(body) } : {}) });
      const type = r.headers.get("content-type") ?? "";
      return { status: r.status, body: type.includes("json") ? await r.json() as any : await r.text() };
    }
    try {
      const report = { requestId: randomUUID(), occurredOn: "2026-11-20", location: "Synthetic client home",
        peopleInvolved: "Synthetic person A", concernType: "neglect", description: "Synthetic description", immediateAction: "Synthetic action" };
      assert.equal((await call("POST", "/safeguarding", "staff", { ...report, occurredOn: "2999-01-01" })).status, 400);
      assert.equal((await call("POST", "/safeguarding", "staff", { ...report, extra: true })).status, 400);
      const created = await call("POST", "/safeguarding", "staff", report);
      assert.equal(created.status, 200);
      assert.match(created.body.reference, /^SG-\d{5}$/);
      // Retrying the same submission is idempotent; another user cannot claim it.
      assert.equal((await call("POST", "/safeguarding", "staff", report)).body.id, created.body.id);
      assert.equal((await call("POST", "/safeguarding", "other", report)).status, 409);

      const staffView = (await call("GET", "/safeguarding", "staff")).body;
      assert.equal(staffView.canManage, false);
      assert.deepEqual(staffView.incidents, []);
      assert.equal(staffView.ownReports.length, 1);
      assert.equal(staffView.ownReports[0].canAttach, true);
      assert.equal(JSON.stringify(staffView).includes("Synthetic description"), false);
      assert.deepEqual((await call("GET", "/safeguarding", "other")).body.ownReports, []);

      const upload = { incidentId: created.body.id, fileName: "synthetic.pdf", contentType: "application/pdf", size: PDF.length };
      assert.equal((await call("POST", "/safeguarding-files/uploads", "other", upload)).status, 404);
      assert.equal((await call("POST", "/safeguarding-files/uploads", "staff", { ...upload, fileName: "../x.pdf" })).status, 400);
      const up = await call("POST", "/safeguarding-files/uploads", "staff", upload);
      assert.equal(up.status, 200);
      assert.equal((await call("POST", `/safeguarding-files/${up.body.id}/scan`, "other")).status, 404);
      const scanned = await call("POST", `/safeguarding-files/${up.body.id}/scan`, "staff");
      assert.equal(scanned.body.status, "clean");
      assert.equal((await call("GET", `/safeguarding-files/${up.body.id}/download`, "staff")).status, 403);
      const download = await call("GET", `/safeguarding-files/${up.body.id}/download`, "manager");
      assert.equal(download.status, 200);
      assert.equal(download.body, PDF.toString());

      const managerView = (await call("GET", "/safeguarding", "manager")).body;
      const incident = managerView.incidents.find((i: any) => i.id === created.body.id);
      assert.equal(incident.description, "Synthetic description");
      assert.equal(incident.reporterName, "Synthetic Carer");
      assert.equal(incident.documents[0].uploadedByName, "Synthetic Carer");

      const update = { revision: incident.revision, status: "under_review", riskLevel: "medium", concernType: "neglect",
        location: incident.location, peopleInvolved: incident.peopleInvolved, description: incident.description,
        immediateAction: incident.immediateAction, localAuthorityReferral: "Synthetic referral 2026-11-21", cqcNotification: "",
        policeNotification: "", otherAgencies: "", managerNotes: "Synthetic notes", outcome: "", note: "" };
      assert.equal((await call("PATCH", `/safeguarding/${incident.id}`, "staff", update)).status, 403);
      assert.equal((await call("PATCH", `/safeguarding/${incident.id}`, "manager", { ...update, status: "closed" })).status, 400);
      const saved = await call("PATCH", `/safeguarding/${incident.id}`, "manager", update);
      assert.equal(saved.status, 200);
      assert.equal(saved.body.status, "under_review");
      assert.ok(saved.body.history.some((h: any) => h.action === "status_under_review"));
      assert.equal((await call("PATCH", `/safeguarding/${incident.id}`, "manager", update)).status, 409);

      // Once review starts, the reporter can no longer attach files or see details.
      assert.equal((await call("GET", "/safeguarding", "staff")).body.ownReports[0].canAttach, false);
      assert.equal((await call("POST", "/safeguarding-files/uploads", "staff", upload)).status, 409);
      assert.equal((await call("DELETE", `/safeguarding-files/${up.body.id}`, "staff")).status, 403);
      assert.equal((await call("DELETE", `/safeguarding-files/${up.body.id}`, "manager")).body.status, "removed");
      assert.deepEqual(removed, [up.body.id]);
      assert.equal((await call("GET", `/safeguarding-files/${up.body.id}/download`, "manager")).status, 423);

      // Shared storage readers must never treat safeguarding originals as general evidence.
      assert.equal(isPersonnelObjectPath(`/objects/safeguarding/${up.body.id}`), true);
    } finally {
      await new Promise<void>((resolve, reject) => server.close(e => e ? reject(e) : resolve()));
      for (const m of mocks) m.mock.restore();
    }
  });
});
