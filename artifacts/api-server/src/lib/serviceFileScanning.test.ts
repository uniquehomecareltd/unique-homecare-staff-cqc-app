import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import test, { mock } from "node:test";
import { eq } from "drizzle-orm";
import { db, documentsTable, serviceFileScansTable } from "@workspace/db";
import { ObjectStorageService } from "./objectStorage";
import { sourceMalwareScanner } from "./sourceMalwareScanner";
import { lookupServiceUpload, scanServiceFile, serviceFileStatus } from "./serviceFileScanning";

test("legacy upload is excluded until verified clean; object replacement invalidates it", async () => {
  const text = `SYNTHETIC evidence ${randomUUID()}`;
  const bytes = Buffer.from(text);
  const [document] = await db.insert(documentsTable).values({ fileName: "synthetic.txt",
    fileSize: bytes.length, contentType: "text/plain",
    objectPath: `/objects/${randomUUID()}`, status: "done", extractedText: "UNTRUSTED OLD TEXT" }).returning();
  const ref = `document:${document.id}`;
  let generation = "v1";
  const storage = mock.method(ObjectStorageService.prototype, "getObjectEntityFile",
    async () => ({
      createReadStream: () => Readable.from([bytes]),
      getMetadata: async () => [{ generation }],
    }) as unknown as Awaited<ReturnType<ObjectStorageService["getObjectEntityFile"]>>);
  const scanner = mock.method(sourceMalwareScanner, "scanSourceBytes", async () => "clean" as const);
  try {
    const file = await lookupServiceUpload(ref);
    assert.ok(file);
    assert.equal((await serviceFileStatus(file)).status, "pending");
    await scanServiceFile(file);
    const clean = await serviceFileStatus(file);
    assert.equal(clean.status, "clean");
    assert.equal(clean.text, text);
    assert.notEqual(clean.text, document.extractedText, "preexisting extraction is never trusted");
    generation = "v2";
    assert.equal((await serviceFileStatus(file)).status, "pending");
    scanner.mock.restore();
    const rejected = mock.method(sourceMalwareScanner, "scanSourceBytes", async () => "rejected" as const);
    try {
      await assert.rejects(scanServiceFile(file), /rejected/);
      assert.equal((await serviceFileStatus(file)).status, "rejected");
      await assert.rejects(scanServiceFile(file), /retry is blocked/);
    } finally { rejected.mock.restore(); }
  } finally {
    storage.mock.restore(); scanner.mock.restore();
    await db.delete(serviceFileScansTable).where(eq(serviceFileScansTable.ref, ref));
    await db.delete(documentsTable).where(eq(documentsTable.id, document.id));
  }
});