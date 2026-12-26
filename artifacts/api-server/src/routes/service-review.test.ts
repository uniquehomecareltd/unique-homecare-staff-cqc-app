import assert from "node:assert/strict";
import test, { mock } from "node:test";
import { eq } from "drizzle-orm";
import { evidenceTable, serviceReviewsTable, usersTable } from "@workspace/db";
import { openai } from "@workspace/integrations-openai-ai-server";
import { serviceFixture } from "../test/service-review-fixture";
import { startServiceReviewBackgroundWorker, stopServiceReviewBackgroundWorker } from "../lib/serviceReviewAdvance";

const enabled = { enabled: true, acknowledged: true, version: 0 };
const complete = { choices: [{ finish_reason: "stop", message: { content: '{"findings":[]}' } }] };
const pause = () => {
  let resolve!: () => void;
  const promise = new Promise<void>(r => { resolve = r; });
  return { promise, resolve };
};

test("concurrent polls admit only one pass, source change invalidates checkpoints, disable discards in-flight output", async () => {
  await serviceFixture(async ({ tx, call, rawCall }) => {
    await tx.insert(evidenceTable).values({ id: 1, kloeId: 1, title: "Synthetic", evidenceType: "Document",
      description: "x".repeat(40_000) });
    let gate: ReturnType<typeof pause> | null = null;
    let entered = pause(), calls = 0;
    const ai = mock.method(openai.chat.completions, "create", (async () => {
      calls++;
      entered.resolve();
      if (gate) await gate.promise;
      return complete;
    }) as unknown as typeof openai.chat.completions.create);
    try {
      assert.equal((await rawCall("PUT", "", { ...enabled, acknowledged: false })).status, 400);
      await call();
      assert.equal(calls, 0, "no separate service consent means no AI");
      let review = await call("PUT", "", enabled);
      assert.equal(review.progress, 1);
      gate = pause(); entered = pause();
      const first = call();
      await entered.promise;
      const other = await call();
      assert.equal(other.status, "running");
      assert.equal(calls, 2);
      gate.resolve(); gate = null;
      review = await first;
      assert.equal(review.evidenceCompleted, 2);
      await tx.update(evidenceTable).set({ description: "changed " + "z".repeat(40_000) }).where(eq(evidenceTable.id, 1));
      review = await call();
      assert.equal(review.evidenceCompleted, 1, "changed sources restart rather than reuse incompatible observations");
      gate = pause(); entered = pause();
      const running = call();
      await entered.promise;
      const [row] = await tx.select().from(serviceReviewsTable);
      const disabled = await call("PUT", "", { enabled: false, acknowledged: false, version: row.version });
      assert.equal(disabled.status, "off");
      gate.resolve(); gate = null;
      await running;
      const [after] = await tx.select().from(serviceReviewsTable);
      assert.equal(after.status, "off");
      assert.deepEqual(after.intermediate, []);
      const before = calls;
      await call();
      assert.equal(calls, before);
    } finally { gate?.resolve(); ai.mock.restore(); }
  });
});

test("demotion during provider call prevents checkpoint storage and further processing", async () => {
  await serviceFixture(async ({ tx, call, rawCall }) => {
    const ai = mock.method(openai.chat.completions, "create", (async () => {
      await tx.update(usersTable).set({ role: "staff" }).where(eq(usersTable.id, "synthetic-service-manager"));
      return complete;
    }) as unknown as typeof openai.chat.completions.create);
    try {
      await call("PUT", "", enabled);
      const [row] = await tx.select().from(serviceReviewsTable);
      assert.equal(row.status, "failed");
      assert.match(row.error!, /authority.*revoked/i);
      assert.equal(row.cursor, 0);
      assert.equal(row.synthesisPasses, 0);
      assert.equal((await rawCall()).status, 403);
      assert.equal(ai.mock.callCount(), 1);
    } finally { ai.mock.restore(); }
  });
});

test("incomplete, refused and invalid outputs require explicit retry; attempts capped and checkpoints retained", async () => {
  await serviceFixture(async ({ tx, call, rawCall }) => {
    await tx.insert(evidenceTable).values({ id: 1, kloeId: 1, title: "Synthetic", evidenceType: "Document",
      description: "x".repeat(40_000) });
    let output = complete;
    const ai = mock.method(openai.chat.completions, "create", (async (_args: unknown, options: { maxRetries: number }) => {
      assert.equal(options.maxRetries, 0);
      return output;
    }) as typeof openai.chat.completions.create);
    try {
      let review = await call("PUT", "", enabled);
      assert.equal(review.evidenceCompleted, 1);
      output = { choices: [{ finish_reason: "length", message: { content: '{"findings":[]}' } }] };
      review = await call();
      assert.equal(review.status, "failed");
      assert.equal(review.evidenceCompleted, 1);
      await call();
      assert.equal(ai.mock.callCount(), 2, "poll never silently replays incomplete provider output");
      output = { choices: [{ finish_reason: "stop", message: { content: "not-valid-json" } }] };
      review = await call("POST", "/retry");
      assert.equal(review.status, "failed");
      assert.equal(ai.mock.callCount(), 3, "unreadable output requires explicit retry");
      output = { choices: [{ finish_reason: "content_filter", message: { content: "" } }] };
      review = await call("POST", "/retry");
      assert.equal(review.status, "failed");
      assert.equal((await rawCall("POST", "/retry", { version: review.version })).status, 409);
      assert.equal(ai.mock.callCount(), 4, "three attempts for the failing pass, not three whole reviews");
      const [row] = await tx.select().from(serviceReviewsTable);
      assert.equal(row.cursor, 1);
      assert.equal(row.stepAttempts, 3);
      assert.deepEqual(review.findings, []);
    } finally { ai.mock.restore(); }
  });
});

test("adding new records preserves already-saved passes and only extracts the newly added record", async () => {
  await serviceFixture(async ({ tx, call }) => {
    await tx.insert(evidenceTable).values([
      { id: 1, kloeId: 1, title: "First evidence", evidenceType: "Document", description: "first " + "a".repeat(16_000) },
      { id: 2, kloeId: 1, title: "Second evidence", evidenceType: "Document", description: "second " + "b".repeat(16_000) },
    ]);
    const extractedRefs: string[][] = [];
    const ai = mock.method(openai.chat.completions, "create", (async (args: any) => {
      const payload = JSON.parse(args.messages[1].content);
      if (payload.records) {
        const refs = [...new Set<string>(payload.records.map((r: { ref: string }) => r.ref))];
        extractedRefs.push(refs);
        return { choices: [{ finish_reason: "stop", message: { content: JSON.stringify({
          findings: [{ type: "supported", summary: `Observed ${refs[0]}`, sourceRefs: [refs[0]], kloeQuestionId: null }],
        }) } }] };
      }
      return { choices: [{ finish_reason: "stop", message: { content: JSON.stringify({
        findings: [{ type: "supported", summary: "Synthesised all records.", sourceRefs: ["evidence:1", "evidence:3"], kloeQuestionId: null }],
      }) } }] };
    }) as unknown as typeof openai.chat.completions.create);
    try {
      let review = await call("PUT", "", enabled);
      assert.equal(review.evidenceCompleted, 1);
      assert.deepEqual(extractedRefs, [["evidence:1"]]);

      // Add a new record after pass 1 is already saved.
      await tx.insert(evidenceTable).values({
        id: 3, kloeId: 1, title: "Third evidence", evidenceType: "Document", description: "third " + "c".repeat(16_000),
      });

      while (review.status !== "ready") review = await call();
      assert.equal(review.current, true);
      assert.equal(extractedRefs.filter(refs => refs.includes("evidence:1")).length, 1,
        "already-saved pass for evidence:1 is preserved and never re-extracted");
      assert.ok(extractedRefs.some(refs => refs.includes("evidence:2")));
      assert.ok(extractedRefs.some(refs => refs.includes("evidence:3")));
      assert.equal(review.included.some(item => item.ref === "evidence:3"), true);
    } finally { ai.mock.restore(); }
  });
});

test("background worker completes a multi-pass review on the server without follow-up browser polls", async () => {
  await serviceFixture(async ({ tx, call }) => {
    await tx.insert(evidenceTable).values([
      { id: 1, kloeId: 1, title: "Background 1", evidenceType: "Document", description: "bg1 " + "a".repeat(16_000) },
      { id: 2, kloeId: 1, title: "Background 2", evidenceType: "Document", description: "bg2 " + "b".repeat(16_000) },
    ]);
    let calls = 0;
    const ai = mock.method(openai.chat.completions, "create", (async (args: any) => {
      calls++;
      const payload = JSON.parse(args.messages[1].content);
      const ref = payload.records ? payload.records[0].ref : "evidence:1";
      return { choices: [{ finish_reason: "stop", message: { content: JSON.stringify({
        findings: [{ type: "supported", summary: `Background pass ${calls}`, sourceRefs: [ref], kloeQuestionId: null }],
      }) } }] };
    }) as unknown as typeof openai.chat.completions.create);
    try {
      startServiceReviewBackgroundWorker();
      const started = await call("PUT", "", enabled);
      assert.ok(["pending", "running", "ready"].includes(started.status));

      // Wait for the server background loop to finish without sending any GET polls.
      const deadline = Date.now() + 10_000;
      while (Date.now() < deadline) {
        const [row] = await tx.select().from(serviceReviewsTable);
        if (row?.status === "ready") break;
        await new Promise(resolve => setTimeout(resolve, 50));
      }
      const [done] = await tx.select().from(serviceReviewsTable);
      assert.equal(done?.status, "ready");
      assert.equal(done?.cursor, 2);
      assert.equal(done?.synthesisPasses, 1);
      assert.equal(calls, 3, "both evidence passes and synthesis ran in the background without browser polling");
    } finally {
      stopServiceReviewBackgroundWorker();
      ai.mock.restore();
    }
  });
});