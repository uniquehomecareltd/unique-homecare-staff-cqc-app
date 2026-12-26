import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import test, { mock } from "node:test";
import { eq, sql } from "drizzle-orm";
import { db, clientProfilesTable, clientSourceDocumentsTable, clientSourceCleanupTable, usersTable } from "@workspace/db";
import { objectStorageClient } from "../lib/objectStorage";
import { retrySourceCleanup } from "../lib/clientSourceDocuments";
import { SOURCE_SCAN_LEASE_MINUTES, sourceScanState } from "../lib/clientSourceScanning";
import { migrateSourceScanColumns } from "../lib/sourceScanMigration";
import { close, listen, request } from "../test/authenticated-request";

test("scan metadata distinguishes active leases, expired explicit retries and final quarantine results", () => {
  const now = Date.now();
  const pending = { scanStatus: "pending", scanStartedAt: new Date(now), extractionError: null };
  assert.deepEqual(sourceScanState(pending, now), { scanInProgress: true, scanRetryAvailable: false });
  assert.deepEqual(sourceScanState({ ...pending, scanStartedAt: new Date(now - SOURCE_SCAN_LEASE_MINUTES * 60_000) }, now),
    { scanInProgress: true, scanRetryAvailable: false }, "boundary lease still excludes duplicate workers");
  assert.deepEqual(sourceScanState({ ...pending, scanStartedAt: new Date(now - SOURCE_SCAN_LEASE_MINUTES * 60_000 - 1) }, now),
    { scanInProgress: false, scanRetryAvailable: true });
  for (const scanStatus of ["pending", "error"])
    assert.deepEqual(sourceScanState({ ...pending, scanStatus, scanStartedAt: null }, now),
      { scanInProgress: false, scanRetryAvailable: true });
  for (const scanStatus of ["clean", "rejected"])
    assert.deepEqual(sourceScanState({ ...pending, scanStatus, scanStartedAt: null }, now),
      { scanInProgress: false, scanRetryAvailable: false });
  assert.deepEqual(sourceScanState({ scanStatus: "clean", scanStartedAt: null, extractionError: "OCR required" }, now),
    { scanInProgress: false, scanRetryAvailable: true });
});

async function ensureSourceTables() {
  await db.execute(sql`CREATE TABLE IF NOT EXISTS client_source_documents (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(), client_id uuid NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
    file_name varchar(255) NOT NULL, file_size integer NOT NULL, content_type varchar(120) NOT NULL,
    object_key uuid NOT NULL UNIQUE, uploaded_at timestamptz NOT NULL DEFAULT now()
  )`);
  await migrateSourceScanColumns();
  await db.execute(sql`CREATE TABLE IF NOT EXISTS client_source_cleanup (
    object_key uuid PRIMARY KEY, enqueued_at timestamptz NOT NULL DEFAULT now(),
    attempts integer NOT NULL DEFAULT 0, last_attempt_at timestamptz
  )`);
}

test("source originals are manager-only, associated with UUID profiles, validated, proxied and retryable on storage failures", async () => {
  await ensureSourceTables();
  const previousDir = process.env.PRIVATE_OBJECT_DIR;
  process.env.PRIVATE_OBJECT_DIR = "/test-private/source-originals";
  const bytes = Buffer.from("%PDF-1.7\nscanned page image, no text layer");
  const objects = new Map<string, Buffer>();
  let failSave = false, failDelete = false, failDeleteKey: string | undefined;
  const bucket = mock.method(objectStorageClient, "bucket", (() => ({
    file: (path: string) => ({
      exists: async () => [objects.has(path)],
      save: async (data: Buffer) => {
        if (failSave) throw new Error("Storage unavailable");
        objects.set(path, Buffer.from(data));
      },
      delete: async () => {
        if (failDelete || (failDeleteKey && path.endsWith(failDeleteKey))) throw new Error("Storage unavailable");
        objects.delete(path);
      },
      createReadStream: () => objects.has(path)
        ? Readable.from([objects.get(path)!])
        : Readable.from((async function* () { throw new Error("File unavailable"); })()),
    }),
  })) as unknown as typeof objectStorageClient.bucket);
  const server = await listen();
  const manager = randomUUID(), staff = randomUUID();
  const [first, second] = await db.insert(clientProfilesTable).values([{ name: "Source A" }, { name: "Source B" }]).returning();
  const base = `/client-profiles/${first.id}/source-documents`;
  const other = `/client-profiles/${second.id}/source-documents`;
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("No listener");
  const sendFile = async (name: string, mime: string, data: Buffer) => {
    const form = new FormData();
    form.append("file", new Blob([new Uint8Array(data)], { type: mime }), name);
    return fetch(`http://127.0.0.1:${address.port}${base}`, {
      method: "POST", headers: { "x-test-role": "admin", "x-test-user-id": manager }, body: form,
    });
  };
  try {
    await db.insert(usersTable).values([{ id: manager, role: "admin" }, { id: staff, role: "staff" }]);
    for (const [method, path] of [
      ["GET", base], ["POST", base],
      ["GET", `${base}/${randomUUID()}/download`], ["DELETE", `${base}/${randomUUID()}`],
      ["POST", `${base}/${randomUUID()}/scan`],
    ]) {
      assert.equal((await request(server, method, path, "none")).status, 401);
      assert.equal((await request(server, method, path, "staff", undefined, staff)).status, 403);
    }
    assert.equal((await request(server, "GET", `/client-profiles/${randomUUID()}/source-documents`, "admin", undefined, manager)).status, 404);
    assert.equal((await sendFile("bad.doc", "application/pdf", bytes)).status, 400);
    assert.equal((await sendFile("bad.pdf", "text/plain", bytes)).status, 400);
    assert.equal((await sendFile("bad.pdf", "application/pdf", Buffer.from("not PDF"))).status, 400);
    assert.equal((await sendFile("big.pdf", "application/pdf", Buffer.alloc(10 * 1024 * 1024 + 1))).status, 400);
    assert.equal((await request(server, "GET", base, "admin", undefined, manager)).body instanceof Array, true);
    assert.equal(objects.size, 0);
    failSave = true;
    assert.equal((await sendFile("source.pdf", "application/pdf", bytes)).status, 502);
    assert.equal((await db.select().from(clientSourceDocumentsTable).where(eq(clientSourceDocumentsTable.clientId, first.id))).length, 0);
    failSave = false;
    const uploaded = await sendFile("scan.pdf", "application/pdf", bytes);
    assert.equal(uploaded.status, 201);
    const meta = await uploaded.json() as { id: string; clientId: string; fileName: string; fileSize: number; contentType: string; uploadedAt: string; scanStatus: string; scannedAt: string | null };
    assert.deepEqual(Object.keys(meta).sort(), ["clientId", "contentType", "extractionError", "fileName", "fileSize", "id", "scanInProgress", "scanRetryAvailable", "scanStatus", "scannedAt", "uploadedAt"]);
    assert.equal(meta.clientId, first.id);
    assert.equal(meta.fileSize, bytes.length);
    assert.equal(meta.contentType, "application/pdf");
    assert.equal(meta.scanStatus, "pending");
    assert.equal(meta.scannedAt, null);
    assert.equal(objects.size, 1);
    assert.equal(((await request(server, "GET", base, "admin", undefined, manager)).body as Array<{ id: string }>)[0].id, meta.id);
    assert.deepEqual((await request(server, "GET", other, "admin", undefined, manager)).body, []);
    assert.equal((await request(server, "GET", `${other}/${meta.id}/download`, "admin", undefined, manager)).status, 404);
    assert.equal((await request(server, "POST", `${other}/${meta.id}/scan`, "admin", undefined, manager)).status, 404);
    assert.equal((await request(server, "DELETE", `${other}/${meta.id}`, "admin", undefined, manager)).status, 404);
    const [stored] = await db.select().from(clientSourceDocumentsTable).where(eq(clientSourceDocumentsTable.id, meta.id));
    assert.equal((await request(server, "GET", `/storage/objects/client-source-documents/${stored.objectKey}`, "admin", undefined, manager)).status, 404,
      "generic storage serving must not bypass client/document authorization");
    // A clean verdict is required before even a manager can proxy the PDF.
    // Clear the token too, so an in-flight automatic scan cannot overwrite this test verdict.
    await db.update(clientSourceDocumentsTable).set({ scanStatus: "rejected", scannedAt: new Date(), scanToken: null, scanStartedAt: null })
      .where(eq(clientSourceDocumentsTable.id, meta.id));
    assert.equal((await request(server, "GET", `${base}/${meta.id}/download`, "admin", undefined, manager)).status, 423);
    assert.equal((await request(server, "POST", `${base}/${meta.id}/scan`, "admin", undefined, manager)).status, 409);
    await db.update(clientSourceDocumentsTable).set({ scanStatus: "clean", scannedAt: new Date() })
      .where(eq(clientSourceDocumentsTable.id, meta.id));
    const download = await fetch(`http://127.0.0.1:${address.port}${base}/${meta.id}/download`, {
      headers: { "x-test-role": "admin", "x-test-user-id": manager },
    });
    assert.equal(download.status, 200);
    assert.equal(download.headers.get("cache-control"), "private, no-store");
    assert.deepEqual(Buffer.from(await download.arrayBuffer()), bytes);
    assert.equal((await request(server, "POST", `${base}/${meta.id}/scan`, "admin", undefined, manager)).status, 409);
    await db.update(clientSourceDocumentsTable).set({
      scanStatus: "clean", extractionError: "Extracted plan text exceeds 100,000 characters.",
      scanToken: null, scanStartedAt: null,
    }).where(eq(clientSourceDocumentsTable.id, meta.id));
    const extractionRetry = await request(server, "POST", `${base}/${meta.id}/scan`, "admin", undefined, manager);
    assert.equal(extractionRetry.status, 200, "previously clean documents with old extraction failures can be rescanned and re-extracted");
    assert.equal((extractionRetry.body as { scanStatus: string }).scanStatus, "pending",
      "re-extraction must quarantine the original until a new malware check succeeds");
    await db.update(clientSourceDocumentsTable).set({
      scanStatus: "clean", extractionError: null, scanToken: null, scanStartedAt: null,
    }).where(eq(clientSourceDocumentsTable.id, meta.id));
    const originalTransaction = db.transaction.bind(db);
    const rollback = mock.method(db, "transaction", (async (work: Parameters<typeof db.transaction>[0]) =>
      originalTransaction(async (tx) => {
        await work(tx);
        throw new Error("Simulated database commit failure");
      })) as typeof db.transaction);
    try {
      assert.equal((await request(server, "DELETE", `${base}/${meta.id}`, "admin", undefined, manager)).status, 500);
    } finally { rollback.mock.restore(); }
    assert.equal((await db.select().from(clientSourceDocumentsTable).where(eq(clientSourceDocumentsTable.id, meta.id))).length, 1);
    assert.equal((await db.select().from(clientSourceCleanupTable).where(eq(clientSourceCleanupTable.objectKey, stored.objectKey))).length, 0);
    assert.equal(objects.size, 1, "database rollback must occur before any storage removal");
    failDelete = true;
    assert.equal((await request(server, "DELETE", `${base}/${meta.id}`, "admin", undefined, manager)).status, 204);
    assert.equal((await db.select().from(clientSourceDocumentsTable).where(eq(clientSourceDocumentsTable.id, meta.id))).length, 0);
    assert.equal((await request(server, "GET", `${base}/${meta.id}/download`, "admin", undefined, manager)).status, 404);
    assert.equal(objects.size, 1, "storage outage leaves inaccessible original queued");
    assert.equal((await db.select().from(clientSourceCleanupTable).where(eq(clientSourceCleanupTable.objectKey, stored.objectKey))).length, 1);
    failDelete = false;
    await retrySourceCleanup();
    assert.equal(objects.size, 0);
    assert.equal((await db.select().from(clientSourceCleanupTable).where(eq(clientSourceCleanupTable.objectKey, stored.objectKey))).length, 0);
    const replacement = await sendFile("another-scan.pdf", "application/pdf", bytes);
    const later = await sendFile("later-scan.pdf", "application/pdf", bytes);
    assert.equal(replacement.status, 201);
    assert.equal(later.status, 201);
    const replacementId = (await replacement.json() as { id: string }).id;
    const laterId = (await later.json() as { id: string }).id;
    const [laterStored] = await db.select().from(clientSourceDocumentsTable).where(eq(clientSourceDocumentsTable.id, laterId));
    assert.equal(objects.size, 2);
    const profileRollback = mock.method(db, "transaction", (async (work: Parameters<typeof db.transaction>[0]) =>
      originalTransaction(async (tx) => {
        await work(tx);
        throw new Error("Simulated database commit failure");
      })) as typeof db.transaction);
    try {
      assert.equal((await request(server, "DELETE", `/client-profiles/${first.id}?version=1`, "admin", undefined, manager)).status, 500);
    } finally { profileRollback.mock.restore(); }
    assert.equal((await db.select().from(clientProfilesTable).where(eq(clientProfilesTable.id, first.id))).length, 1);
    assert.equal(objects.size, 2, "rolled back profile removal cannot touch originals");
    failDeleteKey = laterStored.objectKey;
    assert.equal((await request(server, "DELETE", `/client-profiles/${first.id}?version=1`, "admin", undefined, manager)).status, 204);
    assert.equal(objects.size, 1, "later storage failure leaves one pending, without restoring the profile");
    assert.equal((await db.select().from(clientProfilesTable).where(eq(clientProfilesTable.id, first.id))).length, 0);
    assert.equal((await db.select().from(clientSourceDocumentsTable).where(eq(clientSourceDocumentsTable.id, meta.id))).length, 0);
    assert.equal((await db.select().from(clientSourceDocumentsTable).where(eq(clientSourceDocumentsTable.id, replacementId))).length, 0);
    assert.equal((await db.select().from(clientSourceCleanupTable).where(eq(clientSourceCleanupTable.objectKey, laterStored.objectKey))).length, 1);
    assert.equal((await request(server, "GET", `${base}/${laterId}/download`, "admin", undefined, manager)).status, 404);
    failDeleteKey = undefined;
    await retrySourceCleanup();
    assert.equal(objects.size, 0);
    assert.equal((await db.select().from(clientSourceCleanupTable).where(eq(clientSourceCleanupTable.objectKey, laterStored.objectKey))).length, 0);
  } finally {
    bucket.mock.restore();
    if (previousDir === undefined) delete process.env.PRIVATE_OBJECT_DIR;
    else process.env.PRIVATE_OBJECT_DIR = previousDir;
    await db.delete(clientProfilesTable).where(eq(clientProfilesTable.id, first.id));
    await db.delete(clientProfilesTable).where(eq(clientProfilesTable.id, second.id));
    await db.delete(usersTable).where(eq(usersTable.id, manager));
    await db.delete(usersTable).where(eq(usersTable.id, staff));
    await close(server);
  }
});

test("legacy pending originals stay quarantined; scan leases, storage errors, retries and deletion are enforced", async () => {
  await ensureSourceTables();
  const previousDir = process.env.PRIVATE_OBJECT_DIR;
  process.env.PRIVATE_OBJECT_DIR = "/test-private/source-scan-retries";
  let releaseRead: (() => void) | undefined;
  let waitForRead: Promise<void> | undefined;
  const blockRead = () => {
    waitForRead = new Promise<void>((resolve) => { releaseRead = resolve; });
  };
  const bucket = mock.method(objectStorageClient, "bucket", (() => ({
    file: () => ({
      exists: async () => [true],
      delete: async () => undefined,
      createReadStream: () => Readable.from((async function* () {
        if (waitForRead) await waitForRead;
        throw new Error("Private storage is temporarily unavailable");
      })()),
    }),
  })) as unknown as typeof objectStorageClient.bucket);
  const server = await listen();
  const manager = randomUUID();
  const [profile] = await db.insert(clientProfilesTable).values({ name: "Quarantined source" }).returning();
  const [document] = await db.insert(clientSourceDocumentsTable).values({
    clientId: profile.id, objectKey: randomUUID(), fileName: "legacy.pdf",
    fileSize: 16, contentType: "application/pdf",
  }).returning();
  const base = `/client-profiles/${profile.id}/source-documents/${document.id}`;
  const asManager = (method: string, path: string) => request(server, method, path, "admin", undefined, manager);
  const waitForStatus = async (expected: string) => {
    for (let attempt = 0; attempt < 100; attempt++) {
      const [row] = await db.select().from(clientSourceDocumentsTable).where(eq(clientSourceDocumentsTable.id, document.id));
      if (row?.scanStatus === expected && row.scanToken === null) return row;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    throw new Error(`Timed out waiting for source scan status ${expected}`);
  };
  try {
    await db.insert(usersTable).values({ id: manager, role: "admin" });
    assert.equal(document.scanStatus, "pending", "pre-scan/legacy records default to quarantine");
    assert.equal((await asManager("GET", `${base}/download`)).status, 423);
    assert.equal((await asManager("GET", `/storage/objects/client-source-documents/${document.objectKey}`)).status, 404);
    assert.equal((await asManager("POST", `/client-profiles/${randomUUID()}/source-documents/${document.id}/scan`)).status, 404);
    blockRead();
    const recovered = await asManager("GET", `/client-profiles/${profile.id}/source-documents`);
    assert.equal(recovered.status, 200, "manager polling claims an orphaned pending upload");
    assert.equal((recovered.body as { scanStatus: string }[])[0].scanStatus, "pending");
    assert.equal((await asManager("POST", `${base}/scan`)).status, 409, "active lease excludes duplicate scans");
    assert.equal((await asManager("GET", `${base}/download`)).status, 423);
    releaseRead?.();
    await waitForStatus("error");
    assert.equal((await asManager("GET", `${base}/download`)).status, 423, "scanner/storage outage fails closed");

    blockRead();
    assert.equal((await asManager("POST", `${base}/scan`)).status, 200, "error status permits an immediate retry");
    assert.equal((await asManager("POST", `${base}/scan`)).status, 409);
    await db.update(clientSourceDocumentsTable).set({ scanStartedAt: new Date(Date.now() - (SOURCE_SCAN_LEASE_MINUTES + 1) * 60_000) })
      .where(eq(clientSourceDocumentsTable.id, document.id));
    const stale = await asManager("GET", `/client-profiles/${profile.id}/source-documents`);
    assert.equal((stale.body as { scanStatus: string }[])[0].scanStatus, "error",
      "abandoned scan becomes an explicit error and does not retry on every poll");
    assert.equal((await asManager("GET", `/client-profiles/${profile.id}/source-documents`)).status, 200);
    assert.equal((await asManager("POST", `${base}/scan`)).status, 200, "expired scan lease can be reclaimed");
    assert.equal((await asManager("POST", `${base}/scan`)).status, 409, "new lease excludes another worker");
    assert.equal((await asManager("DELETE", base)).status, 204, "deleting during an in-flight scan remains possible");
    releaseRead?.();
    assert.equal((await asManager("GET", `${base}/download`)).status, 404);
    assert.equal((await asManager("POST", `${base}/scan`)).status, 404);
    assert.equal((await db.select().from(clientSourceDocumentsTable).where(eq(clientSourceDocumentsTable.id, document.id))).length, 0);
  } finally {
    releaseRead?.();
    bucket.mock.restore();
    if (previousDir === undefined) delete process.env.PRIVATE_OBJECT_DIR;
    else process.env.PRIVATE_OBJECT_DIR = previousDir;
    await db.delete(clientProfilesTable).where(eq(clientProfilesTable.id, profile.id));
    await db.delete(usersTable).where(eq(usersTable.id, manager));
    await close(server);
  }
});