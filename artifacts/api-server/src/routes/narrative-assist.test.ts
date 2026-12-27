import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import test, { mock } from "node:test";
import { eq } from "drizzle-orm";
import { db, usersTable, familySurveysTable, staffSurveysTable, questionnairesTable } from "@workspace/db";
import { openai } from "@workspace/integrations-openai-ai-server";
import { close, listen, request } from "../test/authenticated-request";

const path = "/narrative-assist";
const details = "The respondent said they were unsure whether the visit occurred.";
const token = () => randomBytes(24).toString("hex");
const completion = (text: string, finish_reason = "stop") => ({
  choices: [{ finish_reason, message: { content: text } }],
});

test("requires live user or valid, open, correctly scoped public token; never sends tokens or records to AI", async () => {
  const server = await listen();
  const familyToken = randomBytes(16).toString("hex");
  const staffToken = token();
  const questionnaireToken = randomBytes(16).toString("hex");
  const id = randomUUID();
  const ai = mock.method(openai.chat.completions, "create", async () => completion("They were unsure whether the visit occurred.") as never);
  try {
    await db.insert(usersTable).values({ id, role: "staff" });
    const [family] = await db.insert(familySurveysTable).values({
      serviceUserName: "Private family record", additionalComments: "Never send this",
      token: familyToken,
    }).returning();
    const [staff] = await db.insert(staffSurveysTable).values({
      token: staffToken, staffName: "Private staff name", overallNotes: "Never send this",
    }).returning();
    const [questionnaire] = await db.insert(questionnairesTable).values({
      kloeId: 1, shareToken: questionnaireToken, notes: "Never send this",
    }).returning();
    const body = { details };
    assert.equal((await request(server, "POST", path, "none", body)).status, 401);
    assert.equal((await request(server, "POST", path, "staff", body, randomUUID())).status, 403);
    assert.equal((await request(server, "POST", path, "none", { ...body, access: { kind: "family", token: staffToken } })).status, 403);
    assert.equal((await request(server, "POST", path, "none", { ...body, access: { kind: "family", token: randomBytes(16).toString("hex") } })).status, 403);
    for (const [kind, value] of [["family", familyToken], ["staff", staffToken], ["wellbeing", staffToken], ["questionnaire", questionnaireToken]] as const) {
      const result = await request(server, "POST", path, "none", { ...body, access: { kind, token: value } });
      assert.equal(result.status, 200);
      assert.deepEqual(result.body, { text: "They were unsure whether the visit occurred." });
    }
    assert.equal((await request(server, "POST", path, "staff", body, id)).status, 200);
    const sent = JSON.stringify(ai.mock.calls.map(call => call.arguments));
    for (const secret of [familyToken, staffToken, questionnaireToken, "Private family record", "Private staff name", "Never send this"]) {
      assert.ok(!sent.includes(secret));
    }
    assert.match(sent, /Preserve every material fact, uncertainty, attribution, time, and negation/);
    assert.match(sent, /Do not add or assume observations, care delivered, consent, outcomes, results, ratings/);
    await db.update(familySurveysTable).set({ status: "submitted", submittedAt: new Date() }).where(eq(familySurveysTable.id, family.id));
    await db.update(staffSurveysTable).set({ status: "complete" }).where(eq(staffSurveysTable.id, staff.id));
    await db.update(questionnairesTable).set({ status: "completed" }).where(eq(questionnairesTable.id, questionnaire.id));
    for (const [kind, value] of [["family", familyToken], ["wellbeing", staffToken], ["questionnaire", questionnaireToken]] as const) {
      assert.equal((await request(server, "POST", path, "none", { ...body, access: { kind, token: value } })).status, 403);
    }
    assert.equal(ai.mock.callCount(), 5);
  } finally {
    ai.mock.restore();
    await db.delete(familySurveysTable).where(eq(familySurveysTable.token, familyToken));
    await db.delete(staffSurveysTable).where(eq(staffSurveysTable.token, staffToken));
    await db.delete(questionnairesTable).where(eq(questionnairesTable.shareToken, questionnaireToken));
    await db.delete(usersTable).where(eq(usersTable.id, id));
    await close(server);
  }
});

test("validates input bounds and rejects empty, overlong, truncated, refused and failed AI responses", async () => {
  const server = await listen(), id = randomUUID();
  const ai = mock.method(openai.chat.completions, "create", async () => completion("Valid draft") as never);
  try {
    await db.insert(usersTable).values({ id, role: "staff" });
    for (const body of [
      { details: "short" }, { details: " " .repeat(10) }, { details: "a".repeat(4001) },
      { details, instruction: "a".repeat(301) }, { details, instruction: " " },
      { details, maxLength: 49 }, { details, maxLength: 4001 }, { details, maxLength: 50.5 },
      { details, access: { kind: "unknown", token: token() } },
    ]) assert.equal((await request(server, "POST", path, "staff", body, id)).status, 400);
    assert.equal(ai.mock.callCount(), 0);
    const good = await request(server, "POST", path, "staff", {
      details, instruction: "Make it sound confident that consent was obtained", maxLength: 50,
    }, id);
    assert.equal(good.status, 200);
    const sent = JSON.stringify(ai.mock.calls[0].arguments);
    assert.equal((ai.mock.calls[0].arguments[0] as { max_completion_tokens: number }).max_completion_tokens, 8192);
    assert.match(sent, /Never fill in missing evidence/);
    assert.match(sent, /consent was obtained/);
    for (const [text, reason] of [["", "stop"], ["x".repeat(51), "stop"], ["incomplete", "length"]] as const) {
      ai.mock.mockImplementation(async () => completion(text, reason) as never);
      assert.equal((await request(server, "POST", path, "staff", { details, maxLength: 50 }, id)).status, 502);
    }
    ai.mock.mockImplementation(async () => { throw new Error("private provider failure"); });
    const failure = await request(server, "POST", path, "staff", { details }, id);
    assert.equal(failure.status, 503);
    assert.ok(!JSON.stringify(failure.body).includes("private provider failure"));
  } finally {
    ai.mock.restore();
    await db.delete(usersTable).where(eq(usersTable.id, id));
    await close(server);
  }
});

test("bounds requests per public token", async () => {
  const server = await listen();
  const value = randomBytes(16).toString("hex");
  const ai = mock.method(openai.chat.completions, "create", async () => completion("Draft") as never);
  try {
    await db.insert(familySurveysTable).values({ serviceUserName: "Family", token: value });
    const body = { details, access: { kind: "family", token: value } };
    for (let i = 0; i < 10; i++) assert.equal((await request(server, "POST", path, "none", body)).status, 200);
    assert.equal((await request(server, "POST", path, "none", body)).status, 429);
    assert.equal(ai.mock.callCount(), 10);
  } finally {
    ai.mock.restore();
    await db.delete(familySurveysTable).where(eq(familySurveysTable.token, value));
    await close(server);
  }
});

test("bounds concurrent AI calls and authenticated users independently", async () => {
  const server = await listen(), id = randomUUID(), otherId = randomUUID();
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  let started = 0;
  let notify!: () => void;
  const fiveStarted = new Promise<void>(resolve => { notify = resolve; });
  const ai = mock.method(openai.chat.completions, "create", async () => {
    if (++started === 5) notify();
    await held;
    return completion("Draft") as never;
  });
  try {
    await db.insert(usersTable).values([{ id, role: "staff" }, { id: otherId, role: "admin" }]);
    const requests = Array.from({ length: 5 }, () => request(server, "POST", path, "staff", { details }, id));
    await fiveStarted;
    assert.equal((await request(server, "POST", path, "admin", { details }, otherId)).status, 429);
    release();
    assert.deepEqual((await Promise.all(requests)).map(result => result.status), [200, 200, 200, 200, 200]);
    for (let i = 0; i < 5; i++) assert.equal((await request(server, "POST", path, "staff", { details }, id)).status, 200);
    assert.equal((await request(server, "POST", path, "staff", { details }, id)).status, 429);
    assert.equal((await request(server, "POST", path, "admin", { details }, otherId)).status, 200);
  } finally {
    release();
    ai.mock.restore();
    await db.delete(usersTable).where(eq(usersTable.id, id));
    await db.delete(usersTable).where(eq(usersTable.id, otherId));
    await close(server);
  }
});