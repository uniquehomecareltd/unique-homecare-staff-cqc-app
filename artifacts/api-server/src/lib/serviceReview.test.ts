import assert from "node:assert/strict";
import test from "node:test";
import {
  isTransientDbError,
  packServiceSources,
  runWithConcurrencyLimit,
  withTransientDbRetry,
} from "./serviceReview";
import { MAX_BATCH_CHARS } from "./clientCrossCheck";
import { extractionInstruction, findingMessages, promptSize, SERVICE_PASS_CHARS } from "./serviceReviewModel";

test("service evidence packing retains every fragment, exact refs, and Unicode characters", () => {
  const big = "🌿" + "A".repeat(MAX_BATCH_CHARS * 2 + 200) + "終";
  const input = [
    { ref: "evidence:1", text: "first" },
    { ref: "client-document:clean", text: big },
    { ref: "action:9", text: "last" },
  ];
  const batches = packServiceSources(input);
  assert.ok(batches.length > 1);
  assert.ok(batches.every(b => b.text.length <= MAX_BATCH_CHARS));
  assert.ok(batches.every(b => promptSize(findingMessages(b.text, b.refs, new Set(),
    extractionInstruction)) <= SERVICE_PASS_CHARS), "budget includes escaping, system instructions and allowed refs");
  const fragments = batches.flatMap(b => {
    const pieces = (JSON.parse(b.text) as { records: { ref: string; text: string }[] }).records;
    assert.deepEqual([...b.refs].sort(), [...new Set(pieces.map(p => p.ref))].sort());
    return pieces;
  });
  for (const row of input)
    assert.equal(fragments.filter(f => f.ref === row.ref).map(f => f.text).join(""), row.text);
});

test("runWithConcurrencyLimit caps active work and preserves exact result order", async () => {
  let active = 0;
  let maxActive = 0;
  const tasks = Array.from({ length: 15 }, (_, i) => async () => {
    active++;
    maxActive = Math.max(maxActive, active);
    await new Promise((resolve) => setTimeout(resolve, (i % 3) + 1));
    active--;
    return `item-${i}`;
  });
  const out = await runWithConcurrencyLimit(tasks, 4);
  assert.ok(maxActive <= 4, `expected maxActive <= 4, got ${maxActive}`);
  assert.equal(out.length, 15);
  assert.deepEqual(out, Array.from({ length: 15 }, (_, i) => `item-${i}`));
});

test("isTransientDbError identifies transient connection failures including nested cause", () => {
  assert.equal(isTransientDbError(new Error("Authentication timed out")), true);
  assert.equal(
    isTransientDbError(Object.assign(new Error("Failed query: select ..."), { cause: new Error("Authentication timed out") })),
    true,
  );
  assert.equal(isTransientDbError(new Error("Connection terminated unexpectedly")), true);
  assert.equal(isTransientDbError(Object.assign(new Error("read error"), { code: "ECONNRESET" })), true);
  assert.equal(isTransientDbError(Object.assign(new Error("connect failed"), { cause: { code: "ETIMEDOUT" } })), true);
  assert.equal(isTransientDbError(new Error('relation "missing_table" does not exist')), false);
  assert.equal(isTransientDbError(new Error("syntax error at or near")), false);
});

test("withTransientDbRetry retries transient DB errors up to 3 attempts and fails fast on non-transient errors", async () => {
  let transientCalls = 0;
  const value = await withTransientDbRetry(async () => {
    transientCalls++;
    if (transientCalls < 3) {
      throw Object.assign(new Error("Failed query: select 1"), { cause: new Error("Authentication timed out") });
    }
    return "ok";
  }, [1, 1]);
  assert.equal(value, "ok");
  assert.equal(transientCalls, 3);

  let nonTransientCalls = 0;
  await assert.rejects(
    () =>
      withTransientDbRetry(async () => {
        nonTransientCalls++;
        throw new Error('column "bogus" does not exist');
      }, [1, 1]),
    /column "bogus" does not exist/,
  );
  assert.equal(nonTransientCalls, 1);
});