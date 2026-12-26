import assert from "node:assert/strict";
import test, { mock } from "node:test";
import { eq } from "drizzle-orm";
import { evidenceTable, kloeQuestionsTable, serviceReviewsTable } from "@workspace/db";
import { openai } from "@workspace/integrations-openai-ai-server";
import { serviceFixture } from "../test/service-review-fixture";
import { serviceSnapshot } from "../lib/serviceReview";
import { promptSize, SERVICE_MAX_ATTEMPTS, SERVICE_PASS_CHARS, SERVICE_SYNTHESIS_CHARS } from "../lib/serviceReviewModel";

test("71+ nonempty evidence passes retain synthesis nodes across worker restart and two repeated outage windows", async () => {
  await serviceFixture(async ({ tx, call, rawCall }) => {
    await tx.insert(evidenceTable).values(Array.from({ length: 71 }, (_, i) => ({
      id: i + 1, kloeId: 1, title: `Synthetic source ${i + 1}`, evidenceType: "Document",
      description: `${i === 70 ? "FINAL-SOURCE" : "Synthetic"} ${"x".repeat(16_000)}`,
    })));
    // Force synthesis overflow with realistic maximum-length extracted notes
    // and a deliberately large criterion. No empty-note shortcut.
    await tx.insert(kloeQuestionsTable).values({ id: 1, kloeId: 1, questionText: "Criterion " + "q".repeat(92_000) });
    const snapshot = await serviceSnapshot();
    assert.ok(snapshot.batches.length >= 71);
    let calls = 0, extractionCalls = 0, reductions = 0, failReduction = true, failSynthesis = false, sawLast = false;
    const synthesisPayloads: string[] = [];
    const ai = mock.method(openai.chat.completions, "create", (async (args: any, opts: any) => {
      calls++;
      assert.equal(opts.maxRetries, 0);
      const payload = JSON.parse(args.messages[1].content);
      let result: unknown;
      if (payload.records) {
        extractionCalls++;
        assert.ok(promptSize(args.messages) <= SERVICE_PASS_CHARS);
        sawLast ||= payload.records.some((r: { text: string }) => r.text.includes("FINAL-SOURCE"));
        const refs = [...new Set<string>(payload.records.map((r: { ref: string }) => r.ref))];
        result = { findings: [0, 1].map(() => ({ type: "supported", summary: "Observed ".padEnd(300, "n"),
          sourceRefs: refs.slice(0, 8), kloeQuestionId: null })) };
      } else if (Array.isArray(payload)) {
        reductions++;
        synthesisPayloads.push(args.messages[1].content);
        assert.ok(promptSize(args.messages) <= SERVICE_PASS_CHARS);
        if (failReduction) { failReduction = false; throw new Error("Synthetic provider interruption"); }
        if (failSynthesis) throw new Error("Synthetic repeated synthesis outage");
        result = { coveredNodeIds: payload.map((n: { nodeId: number }) => n.nodeId),
          summary: "All supplied synthetic observations preserved, including uncertainty and source distinctions." };
      } else {
        synthesisPayloads.push(args.messages[1].content);
        assert.ok(promptSize(args.messages) <= SERVICE_SYNTHESIS_CHARS);
        assert.ok(payload.observations.some((o: { sourceRefs: string[] }) => o.sourceRefs.includes("evidence:71")),
          "last source participates in synthesis, not just inventory");
        if (failSynthesis) throw new Error("Synthetic repeated synthesis outage");
        result = { findings: [{ type: "supported", summary: "Last synthetic source was considered.",
          sourceRefs: ["evidence:71"], kloeQuestionId: null }] };
      }
      return { choices: [{ finish_reason: "stop", message: { content: JSON.stringify(result) } }] };
    }) as typeof openai.chat.completions.create);
    try {
      let review = await call("PUT", "", { enabled: true, acknowledged: true, version: 0 });
      while (review.status !== "failed" && calls < 300) {
        const before = calls;
        review = await call();
        assert.equal(calls - before, 1, "one advance invokes at most one model step");
        assert.deepEqual(review.findings, []);
      }
      assert.equal(review.status, "failed");
      assert.equal(extractionCalls, snapshot.batches.length);
      assert.ok(sawLast);
      assert.equal(review.evidenceCompleted, snapshot.batches.length);
      const [saved] = await tx.select().from(serviceReviewsTable);
      assert.equal(saved.intermediate.length, extractionCalls * 2);
      await call();
      assert.equal(calls, extractionCalls + 1, "ordinary polls do not retry failed work");
      review = await call("POST", "/retry");
      assert.equal(extractionCalls, snapshot.batches.length, "retry never repeats completed extraction");
      assert.ok(review.synthesisCompleted > 0);
      const [reduced] = await tx.select().from(serviceReviewsTable);
      assert.ok(reduced.synthesisNodes && reduced.synthesisNodes.length < saved.intermediate.length);
      assert.deepEqual(reduced.synthesisNodes.flatMap(n => n.ids).sort((a, b) => a - b),
        Array.from({ length: saved.intermediate.length }, (_, i) => i), "saved nodes still cover every observation");
      // Simulate worker death on the third admission of the next synthesis step.
      await tx.update(serviceReviewsTable).set({ status: "running", leaseToken: "dead-worker",
        leaseUntil: new Date(0), stepAttempts: 3, retryAvailableAt: new Date(0) }).where(eq(serviceReviewsTable.id, 1));
      const stopped = calls;
      review = await call();
      assert.equal(review.status, "failed");
      assert.match(review.error!, /unknown/);
      assert.equal(calls, stopped, "restart requires explicit retry of uncertain call");
      const nodes = (await tx.select().from(serviceReviewsTable))[0].synthesisNodes;
      assert.ok(nodes && nodes.length < saved.intermediate.length);
      const savedSynthesis = {
        fingerprint: reduced.fingerprint, cursor: reduced.cursor, intermediate: reduced.intermediate,
        synthesisNodes: reduced.synthesisNodes, synthesisPasses: reduced.synthesisPasses,
      };
      const attemptsStarted = synthesisPayloads.length;
      failSynthesis = true;
      for (let window = 0; window < 2; window++) {
        for (let attempt = 1; attempt <= SERVICE_MAX_ATTEMPTS; attempt++) {
          review = await call("POST", "/retry", { version: review.version });
          assert.equal(review.status, "failed");
          assert.deepEqual(review.findings, []);
          const [failed] = await tx.select().from(serviceReviewsTable);
          assert.equal(failed.stepAttempts, attempt);
          assert.deepEqual({
            fingerprint: failed.fingerprint, cursor: failed.cursor, intermediate: failed.intermediate,
            synthesisNodes: failed.synthesisNodes, synthesisPasses: failed.synthesisPasses,
          }, savedSynthesis, "outages preserve successful evidence and durable reduction nodes");
          if (attempt === SERVICE_MAX_ATTEMPTS) {
            assert.ok(review.retryAvailableAt);
            assert.equal((await rawCall("POST", "/retry", { version: review.version })).status, 409);
            await tx.update(serviceReviewsTable).set({ retryAvailableAt: new Date(0) })
              .where(eq(serviceReviewsTable.id, 1));
            const beforePoll = calls;
            review = await call();
            assert.equal(calls, beforePoll, "elapsed synthesis cooldown never silently replays on GET");
          }
        }
      }
      assert.equal(synthesisPayloads.length - attemptsStarted, 6);
      assert.equal(new Set(synthesisPayloads.slice(attemptsStarted)).size, 1, "retries use the saved nodes, not earlier reductions");
      failSynthesis = false;
      review = await call("POST", "/retry", { version: review.version });
      assert.equal(review.retryAvailableAt, null);
      assert.equal((await tx.select().from(serviceReviewsTable))[0].stepAttempts, 0);
      while (review.status === "pending" && calls < 400) review = await call();
      assert.equal(review.status, "ready", review.error ?? "");
      assert.equal(review.current, true);
      assert.ok(reductions >= 2);
      assert.equal(extractionCalls, snapshot.batches.length);
      assert.ok(review.included.some(s => s.ref === "evidence:71"));
      assert.equal(review.findings[0].sourceRefs[0], "evidence:71");
      assert.equal(review.totalPasses, review.progress);
    } finally { ai.mock.restore(); }
  });
});

test("over-capacity fails honestly with complete eligible inventory and no provider call", async () => {
  await serviceFixture(async ({ tx, call }) => {
    await tx.insert(evidenceTable).values(Array.from({ length: 257 }, (_, i) => ({
      id: i + 1, kloeId: 1, title: `Synthetic ${i}`, evidenceType: "Document", description: "x".repeat(16_000),
    })));
    const ai = mock.method(openai.chat.completions, "create", (() => {
      throw new Error("Capacity failure must not call provider");
    }) as typeof openai.chat.completions.create);
    try {
      const review = await call("PUT", "", { enabled: true, acknowledged: true, version: 0 });
      assert.equal(review.status, "failed");
      assert.match(review.error!, /257.*256/);
      assert.equal(review.inventory.length, 257);
      assert.equal(review.evidencePasses, 257);
      assert.deepEqual(review.findings, []);
      assert.equal(ai.mock.callCount(), 0);
    } finally { ai.mock.restore(); }
  });
});

test("irreducible criteria envelope is rejected before expensive evidence passes while inventory remains visible", async () => {
  await serviceFixture(async ({ tx, call }) => {
    await tx.insert(kloeQuestionsTable).values({ id: 1, kloeId: 1, questionText: "q".repeat(120_000) });
    const ai = mock.method(openai.chat.completions, "create", (() => {
      throw new Error("An irreducible envelope must fail preflight");
    }) as typeof openai.chat.completions.create);
    try {
      const review = await call("PUT", "", { enabled: true, acknowledged: true, version: 0 });
      assert.equal(review.status, "failed");
      assert.match(review.error!, /criteria and source references alone/);
      assert.equal(review.inventory[0].ref, "kloe:1");
      assert.equal(ai.mock.callCount(), 0);
    } finally { ai.mock.restore(); }
  });
});