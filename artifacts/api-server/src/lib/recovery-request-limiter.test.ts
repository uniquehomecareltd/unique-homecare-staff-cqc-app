import assert from "node:assert/strict";
import crypto from "node:crypto";
import test from "node:test";
import { db } from "@workspace/db";
import { sql } from "drizzle-orm";
import {
  createRecoveryRequestLimiter, recoveryRequestKey, RECOVERY_REQUEST_MAX_KEYS,
} from "./recovery-request-limiter";

test("shared recovery limits survive new instances, expire and stay bounded", async () => {
  // A private schema keeps capacity/expiry fixtures away from real requests.
  const schema = `limiter_test_${crypto.randomBytes(8).toString("hex")}`;
  await db.execute(sql.raw(`CREATE SCHEMA ${schema}`));
  try {
    await db.execute(sql.raw(`CREATE TABLE ${schema}.recovery_request_windows
      (LIKE public.recovery_request_windows INCLUDING ALL)`));
    const store: Pick<typeof db, "transaction"> = {
      transaction: (callback) => db.transaction(async (tx) => {
        await tx.execute(sql.raw(`SET LOCAL search_path TO ${schema}`));
        return callback(tx);
      }),
    };
    const firstWorker = createRecoveryRequestLimiter(store);
    const secondWorker = createRecoveryRequestLimiter(store);
    const results = await Promise.all(Array.from({ length: 24 }, (_, i) =>
      (i % 2 ? firstWorker : secondWorker)("same-ip")));
    assert.equal(results.filter(Boolean).length, 5, "workers share one atomic allowance");
    assert.equal(await createRecoveryRequestLimiter(store)("same-ip"), false, "new instance retains budget");
    assert.equal(await secondWorker("other-ip"), true, "IP budgets are independent");
    const state = await store.transaction((tx) => tx.execute(sql`
      SELECT count, expires_at FROM recovery_request_windows WHERE key = ${recoveryRequestKey("same-ip")}
    `));
    assert.equal(state.rows[0].count, 5, "rejections do not grow the counter");
    await firstWorker("same-ip");
    const after = await store.transaction((tx) => tx.execute(sql`
      SELECT expires_at FROM recovery_request_windows WHERE key = ${recoveryRequestKey("same-ip")}
    `));
    assert.deepEqual(after.rows[0].expires_at, state.rows[0].expires_at, "rejections do not extend the window");

    await store.transaction((tx) => tx.execute(sql`
      UPDATE recovery_request_windows SET expires_at = clock_timestamp() - interval '1 second'
    `));
    assert.equal(await createRecoveryRequestLimiter(store)("same-ip"), true);
    const cleaned = await store.transaction((tx) => tx.execute(sql`SELECT * FROM recovery_request_windows`));
    assert.equal(cleaned.rows.length, 1, "also cleans expired keys that are never requested again");
    assert.equal(cleaned.rows[0].count, 1, "expired budget starts afresh");

    await store.transaction((tx) => tx.execute(sql`
      INSERT INTO recovery_request_windows (key, count, expires_at)
      SELECT md5('capacity-' || n), 1, clock_timestamp() + interval '15 minutes'
      FROM generate_series(1, ${RECOVERY_REQUEST_MAX_KEYS - 1}) AS n
    `));
    const admissions = await Promise.all([firstWorker("new-ip"), secondWorker("another-new-ip")]);
    assert.deepEqual(admissions, [false, false], "capacity fails closed across workers");
    assert.equal(await firstWorker("same-ip"), true, "existing budgets remain usable at capacity");
    const size = await store.transaction((tx) => tx.execute(sql`SELECT count(*)::int AS size FROM recovery_request_windows`));
    assert.equal(size.rows[0].size, RECOVERY_REQUEST_MAX_KEYS);
    await store.transaction((tx) => tx.execute(sql`
      UPDATE recovery_request_windows SET expires_at = clock_timestamp() - interval '1 second'
      WHERE key = md5('capacity-1')
    `));
    assert.equal(await secondWorker("new-ip"), true, "expiry frees capacity");
  } finally {
    await db.execute(sql.raw(`DROP SCHEMA ${schema} CASCADE`));
  }
});

test("store errors never grant a local allowance", async () => {
  const limiter = createRecoveryRequestLimiter({
    transaction: async () => { throw new Error("store unavailable"); },
  });
  await assert.rejects(limiter("ip"), /store unavailable/);
});