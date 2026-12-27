import assert from "node:assert/strict";
import test from "node:test";
import { sql } from "drizzle-orm";
import { db } from "@workspace/db";
import { migrateClientProfileShares } from "./clientProfileShareMigration";

test("production startup migration builds an empty, unique link table on legacy schema and is idempotent", async () => {
  await db.transaction(async (tx) => {
    await tx.execute(sql`SET LOCAL search_path TO pg_temp, public`);
    await tx.execute(sql`CREATE TEMP TABLE clients (id uuid PRIMARY KEY) ON COMMIT DROP`);
    await tx.execute(sql`CREATE TEMP TABLE care_clients (id integer PRIMARY KEY) ON COMMIT DROP`);
    await migrateClientProfileShares(tx);
    await migrateClientProfileShares(tx);
    const table = await tx.execute(sql`SELECT to_regclass('pg_temp.client_profile_shares') AS name`);
    assert.ok(table.rows[0]?.name, "migration must create table in the legacy connection");
    await tx.execute(sql`INSERT INTO clients (id) VALUES ('11111111-1111-4111-8111-111111111111'), ('22222222-2222-4222-8222-222222222222')`);
    await tx.execute(sql`INSERT INTO care_clients (id) VALUES (1)`);
    await tx.execute(sql`INSERT INTO client_profile_shares (profile_id, care_client_id) VALUES ('11111111-1111-4111-8111-111111111111', 1)`);
    await tx.execute(sql`SAVEPOINT duplicate_check`);
    await assert.rejects(
      tx.execute(sql`INSERT INTO client_profile_shares (profile_id, care_client_id) VALUES ('22222222-2222-4222-8222-222222222222', 1)`),
      (error: unknown) => (error as { cause?: { code?: string } }).cause?.code === "23505",
    );
    await tx.execute(sql`ROLLBACK TO SAVEPOINT duplicate_check`);
    await tx.execute(sql`DELETE FROM care_clients WHERE id = 1`);
    const rows = await tx.execute(sql`SELECT * FROM client_profile_shares`);
    assert.equal(rows.rows.length, 0, "deleting the assigned care client revokes its link");
  });
});