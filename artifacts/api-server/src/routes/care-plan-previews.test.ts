import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { mock } from "node:test";
import { eq, sql } from "drizzle-orm";
import { db, carePlanPreviewsTable as previews, carePlanPreviewCallsTable as admissions, clientsTable, clientPlansTable, usersTable, clientAssignmentsTable } from "@workspace/db";
import { openai } from "@workspace/integrations-openai-ai-server";
import { migrateCarePlanPreviews } from "../lib/carePlanPreviewMigration";
import { previewInput, previewTree, PREVIEW_INPUT_CHARS } from "../lib/carePlanPreview";
import { listen, request, close } from "../test/authenticated-request";

const question = "what should we be focusing on for the next 6 months";
const completion = (text: string, finish_reason = "stop") => ({ choices: [{ finish_reason, message: { content: text } }] });
async function fixture(text = "Synthetic evidence. ".repeat(2200) + "TAIL: review falls risk.") {
  await migrateCarePlanPreviews(); // Apply the actual production migration, never push.
  const userId = randomUUID();
  await db.insert(usersTable).values({ id: userId, role: "admin" });
  const [client] = await db.insert(clientsTable).values({ reference: `SYN-${randomUUID()}`, name: "Synthetic preview client", careNeeds: "Stored details unchanged" }).returning();
  const [plan] = await db.insert(clientPlansTable).values({ clientId: client.id, fileName: "synthetic-plan.pdf", fileSize: 20, contentType: "application/pdf", extractedText: text, malwareStatus: "clean" }).returning();
  let server = await listen();
  const path = `/clients/${client.id}/draft`;
  const send = (method: string, suffix = "", body?: unknown) => request(server, method, `${path}${suffix}`, "admin", body, userId);
  const create = () => send("POST", "", { requestId: randomUUID(), planId: plan.id, question, acknowledged: true });
  return { client, plan, userId, send, create,
    restart: async () => { await close(server); server = await listen(); },
    cleanup: async () => { await close(server); await db.delete(clientsTable).where(eq(clientsTable.id, client.id)); await db.delete(usersTable).where(eq(usersTable.id, userId)); await db.delete(admissions).where(eq(admissions.userId, userId)); },
  };
}
type State = { id: string; status: string; completedSteps: number; totalSteps: number; text: string | null; diagnostic: string };

test("exact six-month brief checkpoints long complete notes, includes tail, resumes after restart and never writes client", async () => {
  const f = await fixture();
  const seen: { planText?: string; completeNotes?: { text: string }[]; final: boolean; question: string }[] = [];
  const ai = mock.method(openai.chat.completions, "create", (async (input: { messages: { content: string }[] }) => {
    const payload = JSON.parse(input.messages[1].content);
    seen.push(payload);
    const tail = payload.planText?.includes("TAIL") || payload.completeNotes?.some((n: { text: string }) => n.text.includes("TAIL"));
    return completion(payload.final ? "Six-month review: TAIL falls risk, verify original." : "S".repeat(28000) + (tail ? " TAIL" : ""));
  }) as unknown as typeof openai.chat.completions.create);
  try {
    const created = await f.create(); assert.equal(created.status, 200);
    let state = created.body as State;
    assert.equal(seen.length, 0);
    for (let i = 0; state.status !== "ready"; i++) {
      assert.ok(i < 10);
      const result = await f.send("POST", `/${state.id}/step`, { acknowledged: true, completedSteps: state.completedSteps });
      assert.equal(result.status, 200); state = result.body as State;
      assert.equal(seen.length, i + 1, "one provider call per HTTP step");
      if (state.status !== "ready") assert.equal(state.text, null);
      if (i === 0) {
        await f.restart();
        const recovered = (await f.send("GET", `?planId=${f.plan.id}`)).body as { preview: State };
        assert.equal(recovered.preview.completedSteps, 1);
        assert.equal(seen.length, 1);
        const stale = await f.send("POST", `/${state.id}/step`, { acknowledged: true, completedSteps: 0 });
        assert.equal((stale.body as State).completedSteps, 1); assert.equal(seen.length, 1);
      }
    }
    assert.match(state.text!, /TAIL/);
    assert.ok(seen.at(-1)?.completeNotes?.some(n => n.text.includes("TAIL")), "tail evidence reaches the final synthesis input");
    assert.equal(seen.filter(p => p.planText).map(p => p.planText).join(""), f.plan.extractedText);
    assert.ok(seen.every(p => p.question === question));
    assert.ok(seen.filter(p => p.completeNotes).some(p => JSON.stringify(p).length > 24000), "legacy synthesis failure is covered");
    const [client] = await db.select().from(clientsTable).where(eq(clientsTable.id, f.client.id));
    assert.deepEqual(client, f.client);
  } finally { ai.mock.restore(); await f.cleanup(); }
});

test("expired in-flight checkpoint never replays without explicit retry; completed evidence survives", async () => {
  const f = await fixture();
  let calls = 0;
  const ai = mock.method(openai.chat.completions, "create", (async () => { calls++; return completion("Synthetic complete notes"); }) as unknown as typeof openai.chat.completions.create);
  try {
    let state = (await f.create()).body as State;
    state = (await f.send("POST", `/${state.id}/step`, { acknowledged: true, completedSteps: 0 })).body as State;
    await db.update(previews).set({ status: "running", leaseToken: randomUUID(), leaseUntil: new Date(0) }).where(eq(previews.id, state.id));
    await f.restart();
    const saved = (await f.send("GET", `?planId=${f.plan.id}`)).body as { preview: State };
    assert.equal(saved.preview.status, "retry_required"); assert.equal(saved.preview.text, null);
    await f.send("POST", `/${state.id}/step`, { acknowledged: true, completedSteps: 1 });
    assert.equal(calls, 1);
    assert.equal((await f.send("POST", `/${state.id}/step`, { acknowledged: false, completedSteps: 1, retry: true })).status, 400);
    const retried = await f.send("POST", `/${state.id}/step`, { acknowledged: true, completedSteps: 1, retry: true });
    assert.equal((retried.body as State).completedSteps, 2); assert.equal(calls, 2);
    const [row] = await db.select().from(previews).where(eq(previews.id, state.id));
    assert.equal(row.outputs[0], "Synthetic complete notes");
  } finally { ai.mock.restore(); await f.cleanup(); }
});

test("incomplete, over-budget and uncertain responses return only classified retry state, never partial output", async () => {
  const f = await fixture("Synthetic short complete plan");
  let mode = "length";
  const ai = mock.method(openai.chat.completions, "create", (async () => {
    if (mode === "timeout") throw new Error("PRIVATE PROVIDER PAYLOAD MUST NOT ESCAPE");
    return mode === "length" ? completion("PRIVATE INCOMPLETE", "length") : completion("X".repeat(50000));
  }) as unknown as typeof openai.chat.completions.create);
  try {
    const state = (await f.create()).body as State;
    for (const expected of ["INCOMPLETE_OUTPUT", "OUTPUT_CAPACITY", "PROVIDER_INTERRUPTED"]) {
      const result = await f.send("POST", `/${state.id}/step`, { acknowledged: true, completedSteps: 0, retry: true });
      const body = result.body as State;
      assert.equal(body.status, "retry_required"); assert.equal(body.diagnostic, expected); assert.equal(body.text, null); assert.equal(body.completedSteps, 0);
      assert.ok(!JSON.stringify(body).includes("PRIVATE"));
      mode = mode === "length" ? "oversize" : "timeout";
    }
  } finally { ai.mock.restore(); await f.cleanup(); }
});

test("source quarantine, source replacement and assignment revocation block saved and in-flight results", async () => {
  const f = await fixture("Synthetic short complete plan");
  let mutate = async () => { await db.update(clientPlansTable).set({ malwareStatus: "pending" }).where(eq(clientPlansTable.id, f.plan.id)); };
  let calls = 0;
  const ai = mock.method(openai.chat.completions, "create", (async () => { calls++; await mutate(); return completion("PRIVATE final result"); }) as unknown as typeof openai.chat.completions.create);
  try {
    const state = (await f.create()).body as State;
    assert.equal((await f.send("POST", `/${state.id}/step`, { acknowledged: true, completedSteps: 0 })).status, 423);
    assert.equal((await f.send("GET", `?planId=${f.plan.id}`)).status, 423);
    await db.update(clientPlansTable).set({ malwareStatus: "clean", extractedText: "Changed synthetic source" }).where(eq(clientPlansTable.id, f.plan.id));
    assert.equal((await f.send("GET", `?planId=${f.plan.id}`)).status, 409);
    assert.equal((await f.send("POST", `/${state.id}/step`, { acknowledged: true, completedSteps: 0, retry: true })).status, 409);
    assert.equal(calls, 1);
    const newState = (await f.create()).body as State;
    await db.update(usersTable).set({ role: "staff" }).where(eq(usersTable.id, f.userId));
    await db.insert(clientAssignmentsTable).values({ staffId: f.userId, clientId: f.client.id });
    mutate = async () => { await db.delete(clientAssignmentsTable).where(eq(clientAssignmentsTable.staffId, f.userId)); };
    assert.equal((await f.send("POST", `/${newState.id}/step`, { acknowledged: true, completedSteps: 0 })).status, 404);
    assert.equal((await f.send("GET", `?planId=${f.plan.id}`)).status, 404);
    const rows = await db.select().from(previews).where(eq(previews.clientId, f.client.id));
    assert.ok(rows.every(r => r.outputs.length === 0));
  } finally { ai.mock.restore(); await f.cleanup(); }
});

test("bounded tree consumes all unicode source text and fits long escaped notes without singleton loops", () => {
  const text = ("synthetic 😀\\\"\n".repeat(18000)) + "FINAL TAIL";
  const { parts, nodes } = previewTree(text, question);
  assert.equal(parts.join(""), text);
  assert.equal(nodes.length, parts.length * 2 - 1);
  const outputs: string[] = [];
  for (const node of nodes) {
    const input = previewInput(text, question, outputs);
    assert.ok(Buffer.byteLength(input.content) <= PREVIEW_INPUT_CHARS);
    if ("children" in node) assert.equal(node.children.length, 2);
    outputs.push("\\\"\n".repeat(7000));
  }
});

test("durable lease prevents concurrent duplicate processing and explicit retry fences a late interrupted worker", async () => {
  const f = await fixture("Synthetic single-source evidence");
  let release = () => {}, started = () => {}, calls = 0;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const began = new Promise<void>(resolve => { started = resolve; });
  const ai = mock.method(openai.chat.completions, "create", (async () => {
    calls++;
    if (calls === 1) { started(); await gate; return completion("OLD interrupted worker result"); }
    return completion("NEW explicitly retried result");
  }) as unknown as typeof openai.chat.completions.create);
  let first: ReturnType<typeof f.send> | undefined;
  try {
    const requestId = randomUUID();
    const input = { requestId, planId: f.plan.id, question, acknowledged: true };
    const state = (await f.send("POST", "", input)).body as State;
    assert.equal(((await f.send("POST", "", input)).body as State).id, state.id);
    assert.equal((await db.select().from(previews).where(eq(previews.clientId, f.client.id))).length, 1);
    first = f.send("POST", `/${state.id}/step`, { acknowledged: true, completedSteps: 0 });
    await began;
    const duplicate = await f.send("POST", `/${state.id}/step`, { acknowledged: true, completedSteps: 0, retry: true });
    assert.equal((duplicate.body as State).status, "running"); assert.equal(calls, 1);
    await db.update(previews).set({ leaseUntil: new Date(0) }).where(eq(previews.id, state.id));
    const retry = await f.send("POST", `/${state.id}/step`, { acknowledged: true, completedSteps: 0, retry: true });
    assert.equal((retry.body as State).text, "NEW explicitly retried result");
    release();
    assert.equal(((await first).body as State).text, "NEW explicitly retried result");
    const [row] = await db.select().from(previews).where(eq(previews.id, state.id));
    assert.deepEqual(row.outputs, ["NEW explicitly retried result"]);
  } finally { release(); await first; ai.mock.restore(); await f.cleanup(); }
});

test("admission serializes cross-instance claims at five provider calls, survives job deletion, and expires leases", async () => {
  const f = await fixture("Synthetic admission evidence");
  let release = () => {}, calls = 0;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const ai = mock.method(openai.chat.completions, "create", (async () => { calls++; await gate; return completion("Synthetic completed evidence"); }) as unknown as typeof openai.chat.completions.create);
  const pending: ReturnType<typeof f.send>[] = [];
  try {
    const jobs: State[] = [];
    for (let i = 0; i < 6; i++) jobs.push((await f.create()).body as State);
    // Claims genuinely race through independent database transactions.
    for (const job of jobs.slice(0, 5)) pending.push(f.send("POST", `/${job.id}/step`, { acknowledged: true, completedSteps: 0 }));
    for (let i = 0; calls < 5 && i < 100; i++) await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(calls, 5);
    const sixth = () => f.send("POST", `/${jobs[5].id}/step`, { acknowledged: true, completedSteps: 0 });
    const denied = await sixth();
    assert.equal(denied.status, 429);
    assert.equal((denied.body as { code: string }).code, "PROVIDER_CONCURRENCY_LIMIT");
    assert.equal(calls, 5);
    await db.delete(previews).where(eq(previews.id, jobs[0].id));
    assert.equal((await sixth()).status, 429, "deletion must not free an unresolved provider slot");
    const claims = await db.select().from(admissions).where(eq(admissions.userId, f.userId));
    assert.equal(claims.length, 5, "denied requests do not consume attempts");
    await db.update(admissions).set({ leaseUntil: new Date(0) }).where(eq(admissions.previewId, jobs[0].id));
    pending.push(sixth());
    for (let i = 0; calls < 6 && i < 100; i++) await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(calls, 6, "expired admission is reusable, independently of deleted job");
    release(); await Promise.all(pending);
    const after = await db.select().from(admissions).where(eq(admissions.userId, f.userId));
    assert.ok(after.every(row => row.releasedAt), "settled calls release even when source/job has been removed");
  } finally { release(); await Promise.all(pending); ai.mock.restore(); await f.cleanup(); }
});

test("admission counts retries per unfinished step and across an account; windows expire without losing checkpoints", async () => {
  const f = await fixture();
  let calls = 0;
  const ai = mock.method(openai.chat.completions, "create", (async () => {
    calls++;
    return completion(calls === 1 ? "Synthetic saved checkpoint" : "Synthetic incomplete", calls === 1 ? "stop" : "length");
  }) as unknown as typeof openai.chat.completions.create);
  try {
    const job = (await f.create()).body as State;
    await f.send("POST", `/${job.id}/step`, { acknowledged: true, completedSteps: 0 });
    const retry = (explicit = true) => f.send("POST", `/${job.id}/step`, { acknowledged: true, completedSteps: 1, retry: explicit });
    for (let i = 0; i < 3; i++) assert.equal((await retry()).status, 200);
    const denied = await retry();
    assert.equal(denied.status, 429);
    assert.equal((denied.body as { code: string }).code, "PROVIDER_ATTEMPT_LIMIT");
    assert.equal(calls, 4);
    let [stored] = await db.select().from(previews).where(eq(previews.id, job.id));
    assert.deepEqual(stored.outputs, ["Synthetic saved checkpoint"]);
    // Restart does not reset attempt limits; expired windows do.
    await f.restart();
    assert.equal((await retry()).status, 429);
    await db.update(admissions).set({ startedAt: sql`now() - interval '11 minutes'`, leaseUntil: new Date(0) }).where(eq(admissions.userId, f.userId));
    await retry(false);
    assert.equal(calls, 4, "window expiry never grants implicit replay permission");
    assert.equal((await retry()).status, 200);
    assert.equal(calls, 5);
    // Distributed across different preview IDs/steps so only the account budget
    // can reject this request. These are admission records, never client data.
    await db.insert(admissions).values(Array.from({ length: 29 }, (_, step) => ({
      token: randomUUID(), userId: f.userId, previewId: randomUUID(), step,
      leaseUntil: new Date(0), releasedAt: new Date(),
    })));
    assert.equal((await retry()).status, 429);
    assert.equal(calls, 5);
    [stored] = await db.select().from(previews).where(eq(previews.id, job.id));
    assert.deepEqual(stored.outputs, ["Synthetic saved checkpoint"]);
  } finally { ai.mock.restore(); await f.cleanup(); }
});