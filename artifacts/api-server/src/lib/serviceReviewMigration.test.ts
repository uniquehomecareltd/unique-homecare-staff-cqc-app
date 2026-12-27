import assert from "node:assert/strict";
import test from "node:test";
import { db } from "@workspace/db";
import { sql } from "drizzle-orm";
import { migrateServiceReviews } from "./serviceReviewMigration";
import { SERVICE_RETRY_COOLDOWN_MS } from "./serviceReviewModel";

const timestampMs = (value: unknown) => value instanceof Date ? value.getTime() : new Date(String(value)).getTime();

test("actual startup migration upgrades legacy service review without losing completed or uncertain work", async () => {
  await db.transaction(async tx => {
    await tx.execute(sql`SET LOCAL search_path TO pg_temp`);
    await tx.execute(sql`CREATE TEMP TABLE service_reviews (
      id integer PRIMARY KEY, cursor integer, intermediate jsonb, lease_token text, lease_until timestamptz,
      status text, fingerprint text
    ) ON COMMIT DROP`);
    await tx.execute(sql`INSERT INTO service_reviews VALUES
      (1,71,'[{"summary":"saved"}]'::jsonb,'uncertain-call',NULL,'running','source-hash')`);
    await migrateServiceReviews(tx);
    const first = (await tx.execute(sql`SELECT * FROM service_reviews`)).rows[0];
    assert.equal(first.cursor, 71);
    assert.equal(first.lease_token, "uncertain-call");
    assert.deepEqual(first.intermediate, [{ summary: "saved" }]);
    assert.equal(first.synthesis_nodes, null);
    assert.equal(first.synthesis_passes, 0);
    assert.equal(first.step_attempts, 0);
    assert.equal(first.retry_available_at, null);
    await migrateServiceReviews(tx);
    assert.deepEqual((await tx.execute(sql`SELECT * FROM service_reviews`)).rows[0], first);
  });
});

test("migration gives exhausted legacy steps one cooldown without resetting evidence, nodes or existing deadlines", async () => {
  await db.transaction(async tx => {
    await tx.execute(sql`SET LOCAL search_path TO pg_temp`);
    await tx.execute(sql`CREATE TEMP TABLE service_reviews (
      id integer PRIMARY KEY, cursor integer, intermediate jsonb, synthesis_nodes jsonb,
      synthesis_passes integer, step_attempts integer, status text, fingerprint text,
      lease_token text, lease_until timestamptz, version integer, acknowledged_by text,
      retry_available_at timestamptz
    ) ON COMMIT DROP`);
    await tx.execute(sql`INSERT INTO service_reviews VALUES
      (1,71,'[{"summary":"saved"}]','[{"ids":[0],"summary":"reduced"}]',2,3,'failed','source-hash',
       NULL,NULL,9,'synthetic-manager',NULL),
      (2,1,'[]',NULL,0,2,'failed','source-hash',NULL,NULL,4,'synthetic-manager',NULL),
      (3,71,'[{"summary":"saved"}]','[{"ids":[0],"summary":"reduced"}]',2,3,'failed','source-hash',
       NULL,NULL,10,'synthetic-manager','2000-01-01T00:00:00Z'),
      (4,71,'[{"summary":"saved"}]','[{"ids":[0],"summary":"reduced"}]',2,5,'running','source-hash',
       'uncertain-call',CURRENT_TIMESTAMP + interval '2 minutes',11,'synthetic-manager',NULL)`);
    const before = (await tx.execute(sql`SELECT * FROM service_reviews ORDER BY id`)).rows;
    const [{ now }] = (await tx.execute(sql`SELECT CURRENT_TIMESTAMP AS now`)).rows;
    await migrateServiceReviews(tx);
    const first = (await tx.execute(sql`SELECT * FROM service_reviews ORDER BY id`)).rows;
    assert.equal(timestampMs(first[0].retry_available_at), timestampMs(now) + SERVICE_RETRY_COOLDOWN_MS);
    assert.equal(first[1].retry_available_at, null, "nonexhausted steps need no artificial cooldown");
    assert.deepEqual(first[2].retry_available_at, before[2].retry_available_at, "an elapsed deadline is never extended");
    assert.equal(timestampMs(first[3].retry_available_at),
      timestampMs(first[3].lease_until) + SERVICE_RETRY_COOLDOWN_MS,
      "uncertain active leases retain a conservative deadline");
    first.forEach((row, i) => {
      const { retry_available_at: _after, ...savedAfter } = row;
      const { retry_available_at: _before, ...savedBefore } = before[i];
      assert.deepEqual(savedAfter, savedBefore, "migration must not replay or discard checkpoint state");
    });
    await migrateServiceReviews(tx);
    assert.deepEqual((await tx.execute(sql`SELECT * FROM service_reviews ORDER BY id`)).rows, first);
  });
});

test("migration adds the timestamp to the actual pre-cooldown exhausted schema", async () => {
  await db.transaction(async tx => {
    await tx.execute(sql`SET LOCAL search_path TO pg_temp`);
    await tx.execute(sql`CREATE TEMP TABLE service_reviews (
      id integer PRIMARY KEY, cursor integer, intermediate jsonb, synthesis_nodes jsonb,
      synthesis_passes integer, step_attempts integer, lease_token text, lease_until timestamptz,
      status text, fingerprint text
    ) ON COMMIT DROP`);
    await tx.execute(sql`INSERT INTO service_reviews VALUES
      (1,71,'[{"summary":"saved"}]','[{"ids":[0],"summary":"reduced"}]',2,3,
       'uncertain-call',NULL,'running','source-hash')`);
    const before = (await tx.execute(sql`SELECT * FROM service_reviews`)).rows[0];
    const [{ now }] = (await tx.execute(sql`SELECT CURRENT_TIMESTAMP AS now`)).rows;
    await migrateServiceReviews(tx);
    const { retry_available_at, ...rest } = (await tx.execute(sql`SELECT * FROM service_reviews`)).rows[0];
    assert.equal(timestampMs(retry_available_at), timestampMs(now) + SERVICE_RETRY_COOLDOWN_MS);
    assert.deepEqual(rest, before);
    const first = (await tx.execute(sql`SELECT * FROM service_reviews`)).rows[0];
    await migrateServiceReviews(tx);
    assert.deepEqual((await tx.execute(sql`SELECT * FROM service_reviews`)).rows[0], first);
  });
});