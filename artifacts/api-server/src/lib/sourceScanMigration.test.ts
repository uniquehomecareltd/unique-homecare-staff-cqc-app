import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { sql, eq } from "drizzle-orm";
import { db, clientPlansTable, clientSourceDocumentsTable } from "@workspace/db";
import { migrateCarePlanScanColumns, migrateSourceScanColumns } from "./sourceScanMigration";

test("startup migration upgrades legacy originals idempotently and preserves quarantine", async () => {
  await db.transaction(async (tx) => {
    // A connection-local old table shadows the real one without touching user data.
    // Include non-scan columns supplied by migrateClientCrossChecks, which has
    // its own legacy-upgrade test; only malware columns are absent here.
    await tx.execute(sql`CREATE TEMP TABLE client_source_documents (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(), client_id uuid NOT NULL,
      file_name varchar(255) NOT NULL, file_size integer NOT NULL,
      content_type varchar(120) NOT NULL, object_key uuid NOT NULL UNIQUE,
      extracted_text text, extraction_error text,
      uploaded_at timestamptz NOT NULL DEFAULT now()
    ) ON COMMIT DROP`);
    const id = randomUUID(), clientId = randomUUID(), objectKey = randomUUID();
    await tx.execute(sql`INSERT INTO client_source_documents
      (id, client_id, file_name, file_size, content_type, object_key)
      VALUES (${id}, ${clientId}, 'legacy.pdf', 20, 'application/pdf', ${objectKey})`);
    await migrateSourceScanColumns(tx);
    await migrateSourceScanColumns(tx);
    const [legacy] = await tx.select().from(clientSourceDocumentsTable);
    assert.equal(legacy.scanStatus, "pending");
    assert.equal(legacy.scannedAt, null);
    assert.equal(legacy.scanStartedAt, null);
    assert.equal(legacy.scanToken, null);
    assert.equal(legacy.objectKey, objectKey);
    const [uploaded] = await tx.insert(clientSourceDocumentsTable).values({
      clientId, objectKey: randomUUID(), fileName: "new.pdf", fileSize: 20, contentType: "application/pdf",
    }).returning();
    assert.equal(uploaded.scanStatus, "pending");
    await tx.update(clientSourceDocumentsTable).set({ scanStatus: "clean", scannedAt: new Date() })
      .where(eq(clientSourceDocumentsTable.id, id));
    await migrateSourceScanColumns(tx);
    const [clean] = await tx.select().from(clientSourceDocumentsTable).where(eq(clientSourceDocumentsTable.id, id));
    assert.equal(clean.scanStatus, "clean", "restarting cannot overwrite completed verdicts");
  });
});

test("startup migration upgrades pre-scan care plans, quarantines legacy versions, and preserves verdicts", async () => {
  await db.transaction(async (tx) => {
    // Shadows the live table on this transaction's connection; this verifies
    // the exact startup ALTER against the pre-change schema, not a pushed DB.
    // The separate cross-check migration supplies scan_status (content review,
    // not a malware verdict) before the malware migration runs at startup.
    await tx.execute(sql`CREATE TEMP TABLE care_client_plans (
      id serial PRIMARY KEY, client_id integer NOT NULL,
      file_name varchar(255) NOT NULL, file_size integer NOT NULL,
      content_type varchar(120) NOT NULL, object_key varchar(100) NOT NULL UNIQUE,
      extracted_text text NOT NULL, plan_date date,
      scan_status text NOT NULL DEFAULT 'unverified',
      uploaded_at timestamptz NOT NULL DEFAULT now()
    ) ON COMMIT DROP`);
    const objectKey = randomUUID();
    await tx.execute(sql`INSERT INTO care_client_plans
      (client_id, file_name, file_size, content_type, object_key, extracted_text)
      VALUES (1, 'legacy.pdf', 42, 'application/pdf', ${objectKey}, 'existing extracted text')`);
    await migrateCarePlanScanColumns(tx);
    await migrateCarePlanScanColumns(tx);
    const [legacy] = await tx.select().from(clientPlansTable);
    assert.equal(legacy.malwareStatus, "pending");
    assert.equal(legacy.malwareScannedAt, null);
    assert.equal(legacy.malwareScanStartedAt, null);
    assert.equal(legacy.malwareScanToken, null);
    assert.equal(legacy.objectKey, objectKey);
    assert.equal(legacy.extractedText, "existing extracted text");

    const [uploaded] = await tx.insert(clientPlansTable).values({
      clientId: 1, objectKey: randomUUID(), fileName: "new.pdf", fileSize: 42,
      contentType: "application/pdf", extractedText: "",
    }).returning();
    assert.equal(uploaded.malwareStatus, "pending");
    await tx.update(clientPlansTable).set({ malwareStatus: "clean", malwareScannedAt: new Date() })
      .where(eq(clientPlansTable.id, legacy.id));
    await migrateCarePlanScanColumns(tx);
    const [clean] = await tx.select().from(clientPlansTable).where(eq(clientPlansTable.id, legacy.id));
    assert.equal(clean.malwareStatus, "clean", "restart must not reset a completed verdict");
    assert.ok(clean.malwareScannedAt);
    const constraint = await tx.execute(sql`
      SELECT 1 FROM pg_constraint
      WHERE conname = 'care_plan_malware_status_check'
        AND conrelid = 'care_client_plans'::regclass
    `);
    assert.equal(constraint.rows.length, 1);
  });
});