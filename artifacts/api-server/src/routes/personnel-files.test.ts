import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { mock } from "node:test";
import express from "express";
import { eq, sql } from "drizzle-orm";
import { db, usersTable, personnelDocumentsTable as documents, personnelItemsTable as items } from "@workspace/db";
import router from "./index";
import { personnelFileStore, personnelScanner } from "../lib/personnelFiles";
import { PortalError } from "../lib/portalAccess";

// Deterministic recovery and race coverage for private personnel originals.
// Storage and the malware scanner are in-memory fakes; all data is synthetic.
test("personnel files: interrupted scans, leases, stale results, replaced objects and failed deletions stay fail-closed", async () => {
  process.env.PUBLIC_APP_URL ??= "https://portal.test.invalid";
  await db.transaction(async tx => {
    for (const name of ["users", "staff_invites", "staff_health_rounds", "staff_health_forms", "personnel", "personnel_references",
      "personnel_items", "personnel_documents", "personnel_commands", "personnel_form_versions"])
      await tx.execute(sql.raw(`CREATE TEMP TABLE "${name}" (LIKE public."${name}" INCLUDING ALL) ON COMMIT DROP`));
    await tx.execute(sql`SET LOCAL search_path TO pg_temp`);
    for (const name of ["staff_health_rounds", "staff_health_forms", "personnel", "personnel_references", "personnel_items"]) {
      await tx.execute(sql.raw(`CREATE TEMP SEQUENCE "${name}_pf_seq" START 3000`));
      await tx.execute(sql.raw(`ALTER TABLE "${name}" ALTER COLUMN id SET DEFAULT nextval('${name}_pf_seq')`));
    }
    await tx.insert(usersTable).values([
      { id: "pf-manager", role: "admin", staffCode: "PF-M", firstName: "Synthetic", lastName: "Manager", forcePasswordChange: "false" },
      { id: "pf-staff", role: "staff", staffCode: "PF-S", firstName: "Synthetic", lastName: "Owner", forcePasswordChange: "false" },
      { id: "pf-other", role: "staff", staffCode: "PF-O", firstName: "Synthetic", lastName: "Other", forcePasswordChange: "false" },
    ]);

    // Fake private object storage that mirrors the real generation pinning:
    // a read pinned to an older generation fails closed with 423.
    const pdf = Buffer.from("%PDF-1.4\nsynthetic personnel fixture");
    const objects = new Map<string, { generation: string; bytes: Buffer }>();
    let generationCounter = 0;
    const put = (id: string, bytes = pdf) => { objects.set(id, { generation: `gen-${++generationCounter}`, bytes }); return objects.get(id)!.generation; };
    let readGate: Promise<void> | null = null, onRead: (() => void) | null = null;
    let removeFailures = 0;
    const removed: string[] = [];
    // Each scan call takes the next planned behaviour; default is a clean result.
    type Plan = (bytes: Buffer) => Promise<string>;
    const scanPlan: Plan[] = [];
    const mocks = [
      mock.method(db, "transaction", async (work: (c: typeof tx) => Promise<unknown>) => tx.transaction(work)),
      mock.method(personnelFileStore, "uploadUrl", async (id: string) => { put(id); return "https://storage.invalid/synthetic-upload"; }),
      mock.method(personnelFileStore, "read", async (id: string, size: number, expected?: string) => {
        const object = objects.get(id);
        if (!object || object.bytes.length !== size || (expected && object.generation !== expected))
          throw new PortalError(423, "The stored original changed or has an invalid size. Upload and scan a fresh version.");
        const snapshot = { bytes: object.bytes, generation: object.generation };
        if (readGate) { const gate = readGate; readGate = null; onRead?.(); await gate; }
        return snapshot;
      }),
      mock.method(personnelFileStore, "unchanged", async (id: string, generation: string) => objects.get(id)?.generation === generation),
      mock.method(personnelFileStore, "remove", async (id: string) => {
        if (removeFailures > 0) { removeFailures--; throw new Error("Synthetic storage outage"); }
        objects.delete(id); removed.push(id);
      }),
      mock.method(personnelScanner, "scan", async (bytes: Buffer) => (scanPlan.shift() ?? (async () => "clean"))(bytes)),
    ];
    // A scan that blocks until released, so we can interleave other requests.
    function gatedScan() {
      let release!: (result: string) => void, entered!: () => void;
      const result = new Promise<string>(resolve => { release = resolve; });
      const started = new Promise<void>(resolve => { entered = resolve; });
      scanPlan.push(async () => { entered(); return result; });
      return { release, started };
    }

    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      const id = req.get("x-test-user");
      req.user = id ? { id, role: id === "pf-manager" ? "admin" : "staff" } as Express.User : undefined;
      req.isAuthenticated = (() => !!req.user) as typeof req.isAuthenticated;
      next();
    });
    app.use(router);
    const server = app.listen(0, "127.0.0.1");
    await new Promise<void>(resolve => server.once("listening", resolve));
    const url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    async function call(method: string, path: string, body?: unknown, user = "pf-manager") {
      const response = await fetch(url + path, { method, headers: { "x-test-user": user,
        ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      const text = await response.text();
      return { status: response.status, body: (text.startsWith("{") ? JSON.parse(text) : text) as any };
    }
    const command = (data: Record<string, unknown>, user = "pf-manager") =>
      call("POST", "/staff-portal/hr", { requestId: randomUUID(), ...data }, user);
    const row = async (id: string) => (await tx.select().from(documents).where(eq(documents.id, id)))[0];
    const itemRow = async (id: number) => (await tx.select().from(items).where(eq(items.id, id)))[0];
    const scan = (id: string, user = "pf-staff") => call("POST", `/personnel-files/${id}/scan`, undefined, user);
    const download = (id: string, user = "pf-staff") => call("GET", `/personnel-files/${id}/download`, undefined, user);
    async function assertInaccessible(id: string, label: string) {
      for (const user of ["pf-staff", "pf-manager"]) {
        const res = await download(id, user);
        assert.ok([404, 423].includes(res.status), `${label}: ${user} must not download (got ${res.status})`);
        assert.equal(typeof res.body === "string" && res.body.includes("synthetic personnel fixture"), false, `${label}: bytes leaked`);
      }
    }
    async function newItem(title: string) {
      const created = await command({ action: "create_item", personId: staffPersonId, title, category: "identity",
        phase: "employment", instructions: "Synthetic identity evidence" });
      assert.equal(created.status, 200);
      return created.body.workspace.items.find((i: any) => i.title === title).id as number;
    }
    async function upload(itemId: number) {
      const res = await call("POST", "/personnel-files/uploads", { itemId, fileName: "synthetic.pdf", contentType: "application/pdf", size: pdf.length }, "pf-staff");
      assert.equal(res.status, 200);
      return res.body.id as string;
    }
    const backdateScan = (id: string, ms: number) =>
      tx.update(documents).set({ scanStartedAt: new Date(Date.now() - ms) }).where(eq(documents.id, id));

    let staffPersonId = 0;
    try {
      const workspace = await call("GET", "/staff-portal/hr");
      assert.equal(workspace.status, 200);
      staffPersonId = workspace.body.people.find((p: any) => p.userId === "pf-staff").id;

      // 1. Scanner failure is retryable and never exposes the original.
      {
        const itemId = await newItem("Synthetic interrupted scan");
        const id = await upload(itemId);
        await assertInaccessible(id, "pending");
        scanPlan.push(async () => { throw new Error("Synthetic scanner crash"); });
        const failed = await scan(id);
        assert.equal(failed.status, 200);
        assert.equal(failed.body.status, "error");
        assert.equal((await row(id)).scanToken, null);
        await assertInaccessible(id, "scan error");
        assert.equal((await scan(id, "pf-other")).status, 404);
        const retried = await scan(id);
        assert.equal(retried.body.status, "clean");
        assert.equal((await download(id)).status, 200);
      }

      // 2. A worker that died mid-scan holds an eight-minute lease; inside it the
      //    file stays inaccessible and cannot be rescanned, after it a retry works.
      {
        const itemId = await newItem("Synthetic scan lease");
        const id = await upload(itemId);
        await tx.update(documents).set({ status: "scanning", scanToken: "dead-worker", scanStartedAt: new Date(Date.now() - 7 * 60_000 - 50_000) })
          .where(eq(documents.id, id));
        await assertInaccessible(id, "scanning within lease");
        assert.equal((await scan(id)).status, 409);
        assert.equal((await row(id)).scanToken, "dead-worker");
        const listed = (await call("GET", "/staff-portal/hr", undefined, "pf-staff")).body.items.find((i: any) => i.id === itemId);
        assert.equal(listed.documents[0].status, "scanning");
        await backdateScan(id, 8 * 60_000 + 10_000);
        const recovered = await scan(id);
        assert.equal(recovered.status, 200);
        assert.equal(recovered.body.status, "clean");
        assert.notEqual((await row(id)).scanToken, "dead-worker");
        assert.equal((await download(id)).status, 200);
      }

      // 3. Stale completions cannot overwrite a newer attempt, whether the newer
      //    attempt has already finished or is still running.
      {
        const itemId = await newItem("Synthetic stale scan finished");
        const id = await upload(itemId);
        const stale = gatedScan();
        const staleRequest = scan(id);
        await stale.started;
        await assertInaccessible(id, "scan in flight");
        assert.equal((await scan(id)).status, 409);
        await backdateScan(id, 9 * 60_000);
        scanPlan.push(async () => "rejected");
        const newer = await scan(id);
        assert.equal(newer.body.status, "rejected");
        stale.release("clean");
        assert.equal((await staleRequest).status, 409);
        const doc = await row(id);
        assert.equal(doc.status, "rejected");
        assert.equal(doc.scanToken, null);
        await assertInaccessible(id, "rejected");
        assert.equal((await scan(id)).status, 409, "rejected originals cannot be rescanned into a clean state");
      }
      {
        const itemId = await newItem("Synthetic stale scan overlapping");
        const id = await upload(itemId);
        const stale = gatedScan();
        const staleRequest = scan(id);
        await stale.started;
        await backdateScan(id, 9 * 60_000);
        const newerGate = gatedScan();
        const newerRequest = scan(id);
        await newerGate.started;
        const newerToken = (await row(id)).scanToken;
        stale.release("clean");
        assert.equal((await staleRequest).status, 409);
        const during = await row(id);
        assert.equal(during.status, "scanning");
        assert.equal(during.scanToken, newerToken);
        await assertInaccessible(id, "newer scan still running");
        newerGate.release("rejected");
        assert.equal((await newerRequest).body.status, "rejected");
        await assertInaccessible(id, "newer rejection");
      }

      // 4. Object generation replacement: during a scan, after a clean scan and
      //    during a download read.
      {
        const itemId = await newItem("Synthetic replaced object");
        const id = await upload(itemId);
        const firstGeneration = objects.get(id)!.generation;
        scanPlan.push(async () => { put(id); return "clean"; });
        const raced = await scan(id);
        assert.equal(raced.body.status, "error", "a clean verdict for replaced bytes must not be trusted");
        await assertInaccessible(id, "replaced during scan");
        const rescanned = await scan(id);
        assert.equal(rescanned.body.status, "clean");
        const doc = await row(id);
        assert.notEqual(doc.generation, firstGeneration);
        assert.equal(doc.generation, objects.get(id)!.generation);
        assert.equal((await download(id)).status, 200);
        put(id, Buffer.from("%PDF-1.4\nunscanned replacement!!!!"));
        await assertInaccessible(id, "replaced after clean scan");
        assert.equal((await scan(id)).status, 409);
      }
      {
        const itemId = await newItem("Synthetic download race");
        const id = await upload(itemId);
        assert.equal((await scan(id)).body.status, "clean");
        let gateOpen!: () => void, entered!: () => void;
        readGate = new Promise<void>(resolve => { gateOpen = resolve; });
        const reading = new Promise<void>(resolve => { entered = resolve; });
        onRead = entered;
        const pending = download(id, "pf-manager");
        await reading;
        removeFailures = 1;
        const item = await itemRow(itemId);
        const removal = await command({ action: "remove_document", id: itemId, revision: item.revision, documentId: id, notes: "Synthetic removal during read." });
        assert.equal(removal.status, 503);
        assert.equal((await row(id)).status, "removal_pending");
        gateOpen();
        const result = await pending;
        assert.equal(result.status, 423, "bytes read before removal must not be sent afterwards");
        assert.equal(typeof result.body === "string" && result.body.includes("synthetic personnel fixture"), false);
        onRead = null;
      }

      // 5. Storage deletion failure leaves a durable inaccessible tombstone that
      //    survives a reload and can be finished by retry.
      {
        const itemId = await newItem("Synthetic deletion retry");
        const id = await upload(itemId);
        assert.equal((await scan(id)).body.status, "clean");
        const before = await itemRow(itemId);
        removeFailures = 1;
        const request = { requestId: randomUUID(), action: "remove_document", id: itemId, revision: before.revision, documentId: id, notes: "Synthetic retention deletion." };
        const failed = await call("POST", "/staff-portal/hr", request);
        assert.equal(failed.status, 503);
        assert.equal((await row(id)).status, "removal_pending");
        assert.ok(objects.has(id));
        await assertInaccessible(id, "removal pending");
        assert.equal((await scan(id)).status, 409);
        // Reload: managers and the owner see the pending removal, not a clean file.
        const reloaded = (await call("GET", "/staff-portal/hr")).body.items.find((i: any) => i.id === itemId);
        assert.equal(reloaded.documents.find((d: any) => d.id === id).status, "removal_pending");
        assert.equal(reloaded.revision, before.revision + 1);
        const ownerView = (await call("GET", "/staff-portal/hr", undefined, "pf-staff")).body.items.find((i: any) => i.id === itemId);
        assert.equal(ownerView.documents.find((d: any) => d.id === id).status, "removal_pending");
        // Stale revision without reload is refused; a second outage is still safe.
        assert.equal((await command({ ...request, requestId: randomUUID() })).status, 409);
        removeFailures = 1;
        assert.equal((await call("POST", "/staff-portal/hr", request)).status, 503);
        assert.equal((await row(id)).status, "removal_pending");
        // Retry after reload with the reloaded revision finishes deletion.
        const retried = await command({ action: "remove_document", id: itemId, revision: reloaded.revision, documentId: id, notes: "Retry after storage outage." });
        assert.equal(retried.status, 200);
        const doc = await row(id);
        assert.equal(doc.status, "removed");
        assert.equal(doc.generation, null);
        assert.ok(!objects.has(id));
        assert.equal(retried.body.workspace.items.find((i: any) => i.id === itemId).documents.length, 0);
        await assertInaccessible(id, "removed");
        // Replaying the original request after success remains harmless.
        assert.equal((await call("POST", "/staff-portal/hr", request)).status, 200);
        assert.equal((await row(id)).status, "removed");
        const log = (await itemRow(itemId)).history.map(h => h.action);
        assert.deepEqual(log.filter(a => a === "remove_document").length, 2);
      }

      // 6. Removal or archive during an in-flight scan wins over the late verdict.
      {
        const itemId = await newItem("Synthetic removal during scan");
        const id = await upload(itemId);
        const gate = gatedScan();
        const scanning = scan(id);
        await gate.started;
        const item = await itemRow(itemId);
        assert.equal((await command({ action: "remove_document", id: itemId, revision: item.revision, documentId: id, notes: "Synthetic removal during scan." })).status, 200);
        gate.release("clean");
        assert.equal((await scanning).status, 409);
        assert.equal((await row(id)).status, "removed");
        await assertInaccessible(id, "removed during scan");
      }

      // 7. Archived items: originals stay manager-only, interrupted scans cannot
      //    complete, and the originals can still be removed with history kept.
      {
        const itemId = await newItem("Synthetic archived item");
        const cleanId = await upload(itemId);
        assert.equal((await scan(cleanId)).body.status, "clean");
        const stuckId = await upload(itemId);
        const gate = gatedScan();
        const stuckScan = scan(stuckId);
        await gate.started;
        const pendingId = await upload(itemId);
        let item = await itemRow(itemId);
        assert.equal((await command({ action: "archive_item", id: itemId, revision: item.revision, notes: "Synthetic leaver archive." })).status, 200);
        gate.release("clean");
        assert.equal((await stuckScan).status, 409);
        assert.equal((await row(stuckId)).status, "scanning");
        await backdateScan(stuckId, 9 * 60_000);
        assert.equal((await scan(stuckId)).status, 409, "archived items cannot be rescanned");
        assert.equal((await scan(pendingId)).status, 409);
        await assertInaccessible(stuckId, "archived scanning");
        await assertInaccessible(pendingId, "archived pending");
        assert.equal((await download(cleanId, "pf-staff")).status, 404);
        assert.equal((await download(cleanId, "pf-manager")).status, 200);
        assert.equal((await call("POST", "/personnel-files/uploads", { itemId, fileName: "late.pdf", contentType: "application/pdf", size: pdf.length }, "pf-staff")).status, 409);
        for (const docId of [cleanId, stuckId, pendingId]) {
          item = await itemRow(itemId);
          if (docId === stuckId) removeFailures = 1;
          let res = await command({ action: "remove_document", id: itemId, revision: item.revision, documentId: docId, notes: `Retention schedule ${docId}` });
          if (docId === stuckId) {
            assert.equal(res.status, 503);
            assert.equal((await row(docId)).status, "removal_pending");
            item = await itemRow(itemId);
            res = await command({ action: "remove_document", id: itemId, revision: item.revision, documentId: docId, notes: "Retry retention removal" });
          }
          assert.equal(res.status, 200);
          assert.equal((await row(docId)).status, "removed");
          assert.ok(!objects.has(docId));
        }
        assert.equal((await command({ action: "remove_document", id: itemId, revision: item.revision, documentId: cleanId, notes: "Not a manager" }, "pf-staff")).status, 403);
        await assertInaccessible(cleanId, "archived removed");
        const finalItem = await itemRow(itemId);
        assert.equal(finalItem.archived, true);
        const actions = finalItem.history.map(h => h.action);
        assert.equal(actions.filter(a => a === "upload_requested").length, 3);
        assert.ok(actions.includes("archive_item"));
        assert.equal(actions.filter(a => a === "remove_document").length, 4);
        assert.ok(finalItem.history.some(h => h.notes === "Synthetic leaver archive."));
        assert.ok(finalItem.history.some(h => h.notes === "Retry retention removal"));
        const managerView = (await call("GET", "/staff-portal/hr")).body.items.find((i: any) => i.id === itemId);
        assert.ok(managerView, "archived item record is retained");
        assert.equal(managerView.documents.length, 0);
        assert.ok(managerView.history.length >= 8);
      }
    } finally {
      // A failed assertion may leave a gated request open; do not hang on it.
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
      for (const m of mocks) m.mock.restore();
    }
    throw Object.assign(new Error("rollback"), { rollback: true });
  }).catch(e => { if (!e?.rollback) throw e; });
});
