import assert from "node:assert/strict";
import test from "node:test";
import { db } from "@workspace/db";
import { sql } from "drizzle-orm";
import { migrateCarePlanPreviews } from "./carePlanPreviewMigration";

test("admission migration upgrades a pre-preview schema and preserves checkpoints on repeated startup", async () => {
  await db.transaction(async (tx) => {
    await tx.execute(sql`SET LOCAL search_path TO pg_temp`);
    await tx.execute(sql`CREATE TEMP TABLE care_clients (id integer PRIMARY KEY) ON COMMIT DROP`);
    await tx.execute(sql`CREATE TEMP TABLE care_client_plans (id integer PRIMARY KEY) ON COMMIT DROP`);
    await tx.execute(sql`CREATE TEMP TABLE users (id varchar PRIMARY KEY) ON COMMIT DROP`);
    await migrateCarePlanPreviews(tx);
    await tx.execute(sql`INSERT INTO care_clients VALUES (1)`);
    await tx.execute(sql`INSERT INTO care_client_plans VALUES (2)`);
    await tx.execute(sql`INSERT INTO users VALUES ('synthetic')`);
    await tx.execute(sql`INSERT INTO care_plan_previews (id,client_id,plan_id,user_id,question,fingerprint,total_steps)
      VALUES ('11111111-1111-4111-8111-111111111111',1,2,'synthetic','Synthetic brief','fingerprint',3)`);
    const initial = await tx.execute(sql`SELECT * FROM care_plan_previews`);
    assert.equal(initial.rows[0].status, "pending");
    assert.deepEqual(initial.rows[0].outputs, []);
    await tx.execute(sql`UPDATE care_plan_previews SET outputs='["Synthetic checkpoint"]'::jsonb,status='running',lease_token='22222222-2222-4222-8222-222222222222'`);
    // Simulate the deployed pre-admission schema, including an uncertain call.
    await tx.execute(sql`DROP TABLE care_plan_preview_calls`);
    const before = await tx.execute(sql`SELECT * FROM care_plan_previews`);
    await migrateCarePlanPreviews(tx);
    assert.deepEqual((await tx.execute(sql`SELECT * FROM care_plan_previews`)).rows, before.rows);
    const admissions = await tx.execute(sql`SELECT * FROM care_plan_preview_calls`);
    assert.equal(admissions.rows.length, 1);
    assert.equal(admissions.rows[0].step, 1);
    assert.equal(admissions.rows[0].released_at, null);
    await migrateCarePlanPreviews(tx);
    assert.deepEqual((await tx.execute(sql`SELECT * FROM care_plan_preview_calls`)).rows, admissions.rows);
    await tx.execute(sql`DELETE FROM care_client_plans`);
    assert.equal((await tx.execute(sql`SELECT * FROM care_plan_previews`)).rows.length, 0);
    await tx.execute(sql`DROP TABLE care_plan_previews`);
    await tx.execute(sql`DROP TABLE care_plan_preview_calls`);
  });
});