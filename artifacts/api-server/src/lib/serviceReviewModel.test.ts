import assert from "node:assert/strict";
import test, { mock } from "node:test";
import type { ServiceFinding } from "@workspace/db";
import { openai } from "@workspace/integrations-openai-ai-server";
import { extractionInstruction, initialNodes, reduceServiceNotes, sanitizeServiceFindings,
  serviceCompare, SERVICE_PASS_CHARS, synthesisInstruction, synthesisPlan } from "./serviceReviewModel";

test("reduction validates coverage and size; every successful merge strictly reduces node count without removing citation provenance", async () => {
  const observations: ServiceFinding[] = Array.from({ length: 142 }, (_, i) => ({
    type: "supported", summary: "Synthetic observation ".padEnd(300, "x"),
    sourceRefs: [`evidence:${i}`], kloeQuestionId: null,
  }));
  const nodes = initialNodes(observations);
  const criteria = [{ ref: "kloe:1", kloeId: 1, question: "q".repeat(92_000) }];
  const inventory = [{ ref: "kloe:1" }, ...observations.flatMap(o => o.sourceRefs.map(ref => ({ ref })))];
  const direct = synthesisPlan(observations, nodes, [{ ...criteria[0], question: "Ordinary criterion" }], inventory);
  assert.equal(direct.kind, "final", "71 nonempty two-observation passes need no reduction when the complete prompt fits");
  if (direct.kind === "final") {
    const sent = JSON.parse(direct.text).observations;
    assert.equal(sent.length, observations.length);
    assert.deepEqual(sent.at(-1).sourceRefs, observations.at(-1)!.sourceRefs);
  }
  const plan = synthesisPlan(observations, nodes, criteria, inventory);
  assert.equal(plan.kind, "reduce");
  if (plan.kind !== "reduce") return;
  let response: unknown = {};
  const ai = mock.method(openai.chat.completions, "create", (async () => ({
    choices: [{ finish_reason: "stop", message: { content: JSON.stringify(response) } }],
  })) as unknown as typeof openai.chat.completions.create);
  try {
    const ids = plan.selected.map((_, i) => i);
    for (const bad of [
      { coveredNodeIds: ids.slice(1), summary: "Omitted first" },
      { coveredNodeIds: ids.map(() => 0), summary: "Duplicated coverage" },
      { coveredNodeIds: ids, summary: "x".repeat(2001) },
      { coveredNodeIds: ids, summary: "" },
    ]) {
      response = bad;
      await assert.rejects(reduceServiceNotes(plan), /complete node coverage/);
    }
    response = { coveredNodeIds: ids, summary: "Synthetic condensed observations." };
    const merged = await reduceServiceNotes(plan);
    const next = [merged, ...nodes.slice(plan.selected.length)];
    assert.ok(next.length < nodes.length);
    assert.deepEqual(next.flatMap(n => n.ids), nodes.flatMap(n => n.ids));
    assert.deepEqual(merged.ids.flatMap(id => observations[id].sourceRefs),
      plan.selected.flatMap(n => n.ids.flatMap(id => observations[id].sourceRefs)));
  } finally { ai.mock.restore(); }
});

test("sanitizeServiceFindings strips unverified refs, drops partial-source gaps, and enforces portal-source grounding", () => {
  const refs = new Set(["evidence:1", "audit:2", "kloe:10"]);
  const questions = new Set([10]);

  const extraction = sanitizeServiceFindings([
    { type: "supported", summary: "Valid with stray ref", sourceRefs: ["evidence:1", "fake:99"], kloeQuestionId: 10 },
    { type: "missing_evidence", summary: "Unsupported partial gap", sourceRefs: ["kloe:10"], kloeQuestionId: 10 },
    { type: "open_action", summary: "Only unverified refs", sourceRefs: ["fake:1"], kloeQuestionId: null },
  ], refs, questions, true);
  assert.equal(extraction.findings.length, 1);
  assert.deepEqual(extraction.findings[0], {
    type: "supported",
    summary: "Valid with stray ref",
    sourceRefs: ["evidence:1"],
    kloeQuestionId: null,
  });
  assert.equal(extraction.droppedCount, 2);
  assert.deepEqual(extraction.strippedRefs, ["fake:99", "fake:1"]);

  const synthesis = sanitizeServiceFindings([
    { type: "supported", summary: "Valid claim missing kloe ref", sourceRefs: ["evidence:1", "fake:2"], kloeQuestionId: 10 },
    { type: "missing_evidence", summary: "Gap inferring question id", sourceRefs: ["kloe:10"], kloeQuestionId: null },
    { type: "supported", summary: "Claim with only kloe ref", sourceRefs: ["kloe:10"], kloeQuestionId: 10 },
    { type: "missing_evidence", summary: "Gap with unknown question", sourceRefs: ["evidence:1"], kloeQuestionId: 999 },
  ], refs, questions, false);
  assert.equal(synthesis.findings.length, 2);
  assert.deepEqual(synthesis.findings[0], {
    type: "supported",
    summary: "Valid claim missing kloe ref",
    sourceRefs: ["evidence:1", "kloe:10"],
    kloeQuestionId: 10,
  });
  assert.deepEqual(synthesis.findings[1], {
    type: "missing_evidence",
    summary: "Gap inferring question id",
    sourceRefs: ["kloe:10"],
    kloeQuestionId: 10,
  });
});

test("serviceCompare auto-retries up to 2 times on all-unverified output and drops cleanly if still unverified", async () => {
  const refs = new Set(["evidence:1"]);
  let calls = 0;
  const prompts: string[] = [];
  let mode: "recover_on_retry" | "always_invalid" = "recover_on_retry";
  const ai = mock.method(openai.chat.completions, "create", (async (args: any) => {
    calls++;
    prompts.push(args.messages[0].content);
    const content = mode === "recover_on_retry" && calls === 2
      ? JSON.stringify({ findings: [{ type: "supported", summary: "Grounded on retry.", sourceRefs: ["evidence:1"], kloeQuestionId: null }] })
      : JSON.stringify({ findings: [{ type: "supported", summary: "Invented ref.", sourceRefs: ["fake:123"], kloeQuestionId: null }] });
    return { choices: [{ finish_reason: "stop", message: { content } }] };
  }) as unknown as typeof openai.chat.completions.create);
  try {
    const recovered = await serviceCompare('{"records":[]}', refs, new Set(), extractionInstruction, SERVICE_PASS_CHARS);
    assert.equal(calls, 2);
    assert.match(prompts[1], /STRICT GROUNDING RETRY \(1\/2\)/);
    assert.match(prompts[1], /fake:123/);
    assert.deepEqual(recovered, [{ type: "supported", summary: "Grounded on retry.", sourceRefs: ["evidence:1"], kloeQuestionId: null }]);

    calls = 0;
    mode = "always_invalid";
    const dropped = await serviceCompare('{"records":[]}', refs, new Set(), extractionInstruction, SERVICE_PASS_CHARS);
    assert.equal(calls, 3, "initial attempt plus 2 grounded retries");
    assert.deepEqual(dropped, [], "unverified findings are dropped rather than pausing the review");
  } finally { ai.mock.restore(); }
});