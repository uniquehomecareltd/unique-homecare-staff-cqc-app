import assert from "node:assert/strict";
import test from "node:test";
import { sql } from "drizzle-orm";
import { db } from "@workspace/db";
import { migrateClientDocumentDrafts } from "./clientDocumentDraftMigration";

test("startup upgrades legacy drafts additively and preserves checkpoints on repeated migration", async () => {
  await db.transaction(async (tx) => {
    await tx.execute(sql`SET LOCAL search_path TO pg_temp, public`);
    await tx.execute(sql`CREATE TEMP TABLE clients (id uuid PRIMARY KEY) ON COMMIT DROP`);
    await tx.execute(sql`
      CREATE TEMP TABLE client_document_drafts (
        profile_id uuid PRIMARY KEY, enabled integer, consent_version integer,
        version integer, status text, fingerprint text, suggestions jsonb
      ) ON COMMIT DROP
    `);
    await tx.execute(sql`
      INSERT INTO client_document_drafts VALUES
      ('11111111-1111-4111-8111-111111111111', 1, 2, 7, 'ready',
       'synthetic-fingerprint', '[{"text":"Synthetic saved suggestion"}]'::jsonb)
    `);
    await migrateClientDocumentDrafts(tx);
    const before = await tx.execute(sql`SELECT * FROM client_document_drafts`);
    assert.equal(before.rows[0].completed_passes, 0);
    assert.equal(before.rows[0].total_passes, 0);
    assert.equal(before.rows[0].pass_attempts, 0);
    assert.deepEqual(before.rows[0].intermediate, []);
    assert.equal(before.rows[0].version, 7);
    assert.equal(before.rows[0].enabled, 1);
    assert.equal(before.rows[0].consent_version, 2);
    assert.equal(before.rows[0].status, "ready");
    assert.deepEqual(before.rows[0].suggestions, [{ text: "Synthetic saved suggestion" }]);
    await tx.execute(sql`
      UPDATE client_document_drafts SET completed_passes = 2, total_passes = 5,
        pass_attempts = 1, intermediate = '[{"ref":"synthetic-ref","part":1}]'::jsonb
    `);
    const checkpoint = await tx.execute(sql`SELECT * FROM client_document_drafts`);
    await migrateClientDocumentDrafts(tx);
    const after = await tx.execute(sql`SELECT * FROM client_document_drafts`);
    assert.deepEqual(after.rows, checkpoint.rows);
  });
});

test("startup creates draft table on fresh schema with safe defaults and cascading ownership", async () => {
  await db.transaction(async (tx) => {
    await tx.execute(sql`SET LOCAL search_path TO pg_temp`);
    await tx.execute(sql`CREATE TEMP TABLE clients (id uuid PRIMARY KEY) ON COMMIT DROP`);
    await migrateClientDocumentDrafts(tx);
    await migrateClientDocumentDrafts(tx);
    await tx.execute(sql`INSERT INTO clients VALUES ('22222222-2222-4222-8222-222222222222')`);
    await tx.execute(sql`INSERT INTO client_document_drafts (profile_id) VALUES ('22222222-2222-4222-8222-222222222222')`);
    const defaults = await tx.execute(sql`SELECT * FROM client_document_drafts`);
    assert.equal(defaults.rows[0].enabled, 0);
    assert.equal(defaults.rows[0].completed_passes, 0);
    assert.deepEqual(defaults.rows[0].intermediate, []);
    await tx.execute(sql`DELETE FROM clients`);
    const after = await tx.execute(sql`SELECT * FROM client_document_drafts`);
    assert.equal(after.rows.length, 0);
    await tx.execute(sql`DROP TABLE client_document_drafts`);
  });
});