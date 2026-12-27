import assert from "node:assert/strict";
import test from "node:test";
import { db } from "@workspace/db";
import { sql } from "drizzle-orm";
import { migrateAuditDrafts } from "./auditDraftMigration";

test("startup migration upgrades legacy audit tables in place and is repeatable", async () => {
  await db.transaction(async tx => {
    await tx.execute(sql`SET LOCAL search_path TO pg_temp`);
    await tx.execute(sql`CREATE TEMP TABLE audits (id integer PRIMARY KEY, audit_date date NOT NULL, title text) ON COMMIT DROP`);
    await tx.execute(sql`CREATE TEMP TABLE audit_findings (id integer PRIMARY KEY, detail text) ON COMMIT DROP`);
    await tx.execute(sql`INSERT INTO audits VALUES (1,'2025-01-01','Original inspection')`);
    await tx.execute(sql`INSERT INTO audit_findings VALUES (1,'Original finding')`);
    await migrateAuditDrafts(tx);
    const audit = (await tx.execute(sql`SELECT * FROM audits`)).rows[0];
    const finding = (await tx.execute(sql`SELECT * FROM audit_findings`)).rows[0];
    assert.equal(audit.title, "Original inspection");
    assert.equal(audit.record_kind, "inspection");
    assert.equal(audit.provenance, null);
    assert.equal(finding.ai_suggestion, false);
    assert.deepEqual(finding.source_citations, []);
    await tx.execute(sql`INSERT INTO audits (id,title,record_kind) VALUES (2,'Evidence review','ai_evidence_review')`);
    await migrateAuditDrafts(tx);
    assert.deepEqual((await tx.execute(sql`SELECT * FROM audits WHERE id=1`)).rows[0], audit);
    assert.deepEqual((await tx.execute(sql`SELECT * FROM audit_findings`)).rows[0], finding);
    await tx.execute(sql`DROP TABLE audit_drafts, audit_draft_settings`);
  });
});