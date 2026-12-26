import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { mock } from "node:test";
import { eq, inArray } from "drizzle-orm";
import { db, usersTable, visitSpotChecksTable, visitSpotCheckActionsTable } from "@workspace/db";
import { openai } from "@workspace/integrations-openai-ai-server";
import { close, listen, request } from "../test/authenticated-request";

const keys = ["consent_dignity", "infection_prevention", "moving_handling", "medications", "care_records",
  "feedback_followup", "safe_practice", "effective_practice", "caring_practice", "responsive_practice", "well_led_practice"];
const observations = (status = "meets_standard") =>
  keys.map((key) => ({ key, status, notes: "Observed and discussed during the visit." }));
const complete = () => ({
  staffObserved: "Staff UH-101", clientIdentifier: "REF-102", visitDate: new Date().toISOString().slice(0, 10),
  visitTime: "11:30", purpose: "Observe delivery of planned care", consentResponse: "yes",
  strengths: "Respectful communication", feedback: "Discussed visit and plan with staff", trainingAssessment: "none",
  observations: observations(),
});

test("partial draft submits with unanswered fields and no actions; invalid dates still fail", async () => {
  const server = await listen(), mentorId = randomUUID();
  let id: number | undefined;
  try {
    await db.insert(usersTable).values({ id: mentorId, role: "staff", isVisitMentor: true });
    const created = await request(server, "POST", "/visit-spot-checks", "staff", {}, mentorId);
    assert.equal(created.status, 201);
    id = (created.body as { id: number }).id;
    const path = `/visit-spot-checks/${id}`;
    // Shape sent by the form for a partially filled draft (not a submit).
    const draft = {
      staffObserved: "Staff UH-101", clientIdentifier: null, visitDate: null, visitTime: null,
      purpose: null, consentResponse: "pending", consentNotes: null, strengths: null, feedback: null,
      trainingAssessment: "identified", trainingNeeds: [{
        subject: "medication", carerRequest: "", mentorRecommendation: "", actionRequired: "",
      }], observations: observations("pending").map((item) => ({ ...item, notes: "" })),
    };
    const saved = await request(server, "PATCH", path, "staff", draft, mentorId);
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    assert.equal((saved.body as { staffObserved: string }).staffObserved, "Staff UH-101");
    assert.equal((saved.body as { visitDate: string | null }).visitDate, null);
    assert.equal((saved.body as { trainingNeeds: { actionRequired: string }[] }).trainingNeeds[0].actionRequired, "");
    const invalid = await request(server, "PATCH", path, "staff", { visitTime: "25:99" }, mentorId);
    assert.equal(invalid.status, 400);
    assert.match((invalid.body as { error: string }).error, /visit time.*HH:mm/i);
    const future = await request(server, "PATCH", path, "staff", { visitDate: "3000-01-01" }, mentorId);
    assert.equal(future.status, 400);
    assert.match((future.body as { error: string }).error, /visit date cannot be in the future/i);
    const incompleteNeed = await request(server, "PATCH", path, "staff", { trainingNeeds: [{
      subject: "medication", carerRequest: "", mentorRecommendation: "",
    }] }, mentorId);
    assert.equal(incompleteNeed.status, 400);
    assert.match((incompleteNeed.body as { error: string }).error, /training need 1.*action required/i);
    const persisted = await request(server, "GET", path, "staff", undefined, mentorId);
    assert.equal((persisted.body as { staffObserved: string }).staffObserved, "Staff UH-101");
    const submitted = await request(server, "POST", `${path}/submit`, "staff", undefined, mentorId);
    assert.equal(submitted.status, 200);
    assert.equal((submitted.body as { visitDate: null }).visitDate, null);
    assert.equal((submitted.body as { consentResponse: string }).consentResponse, "pending");
    assert.equal((submitted.body as { observations: { status: string }[] }).observations.every((o) => o.status === "pending"), true);
    assert.deepEqual((submitted.body as { actions: unknown[] }).actions, []);
  } finally {
    if (id) await db.delete(visitSpotChecksTable).where(eq(visitSpotChecksTable.id, id));
    await db.delete(usersTable).where(eq(usersTable.id, mentorId));
    await close(server);
  }
});

test("spot checks require live designation, isolate mentor records and lock submitted observations", async () => {
  const server = await listen();
  const mentorId = randomUUID(), otherId = randomUUID(), managerId = randomUUID();
  const ids: number[] = [];
  try {
    await db.insert(usersTable).values([
      { id: mentorId, email: `${mentorId}@example.test`, role: "staff", isVisitMentor: true, firstName: "Mentor" },
      { id: otherId, email: `${otherId}@example.test`, role: "staff", isVisitMentor: true, firstName: "Other" },
      { id: managerId, email: `${managerId}@example.test`, role: "admin", isVisitMentor: false, firstName: "Manager" },
    ]);
    const path = "/visit-spot-checks";
    assert.equal((await request(server, "GET", path, "none")).status, 401);
    assert.equal((await request(server, "POST", path, "staff", {}, managerId)).status, 403,
      "admin role alone does not grant mentor create");
    assert.equal((await request(server, "POST", path, "admin", {}, managerId)).status, 403);
    const created = await request(server, "POST", path, "staff", { mentorId: otherId, status: "reviewed" }, mentorId);
    assert.equal(created.status, 201);
    const id = (created.body as { id: number }).id; ids.push(id);
    assert.equal((created.body as { mentorId: string }).mentorId, mentorId);
    assert.equal((created.body as { status: string }).status, "draft");
    assert.equal((created.body as { observations: { status: string }[] }).observations.every((o) => o.status === "pending"), true);
    const second = await request(server, "POST", path, "staff", {}, otherId);
    assert.equal(second.status, 201); ids.push((second.body as { id: number }).id);
    const mine = await request(server, "GET", path, "staff", undefined, mentorId);
    assert.deepEqual((mine.body as { id: number }[]).map((r) => r.id), [id]);
    assert.equal((await request(server, "GET", `${path}/${id}`, "staff", undefined, otherId)).status, 404);
    assert.equal((await request(server, "PATCH", `${path}/${id}`, "staff", complete(), otherId)).status, 404);
    assert.equal((await request(server, "DELETE", `${path}/${id}`, "staff", undefined, otherId)).status, 404);
    assert.equal((await request(server, "POST", `${path}/${id}/submit`, "staff", undefined, otherId)).status, 404);
    assert.equal((await request(server, "POST", `${path}/${id}/actions`, "staff",
      { observationKey: "care_records", title: "Cross-user", owner: "Nobody", dueDate: "2026-10-10" }, otherId)).status, 404);
    const all = await request(server, "GET", path, "admin", undefined, managerId);
    assert.equal((all.body as unknown[]).length, 2);
    for (const invalid of ["2026-02-30", "3000-01-01"]) {
      assert.equal((await request(server, "PATCH", `${path}/${id}`, "staff", { visitDate: invalid }, mentorId)).status, 400);
    }
    assert.equal((await request(server, "PATCH", `${path}/${id}`, "staff",
      { observations: observations("pending").slice(1) }, mentorId)).status, 400);
    const concern = observations();
    concern[0] = { key: "consent_dignity", status: "concern", notes: "Client choice was not clearly documented." };
    assert.equal((await request(server, "PATCH", `${path}/${id}`, "staff", { ...complete(), observations: concern }, mentorId)).status, 200);
    const action = await request(server, "POST", `${path}/${id}/actions`, "staff", {
      observationKey: "consent_dignity", title: "Review consent process", owner: "Team lead",
      dueDate: "2026-10-20",
    }, mentorId);
    assert.equal(action.status, 201);
    const actionId = (action.body as { id: number }).id;
    assert.equal((await request(server, "POST", `${path}/${id}/submit`, "staff", undefined, mentorId)).status, 200);
    assert.equal((await request(server, "POST", `${path}/${id}/submit`, "staff", undefined, mentorId)).status, 409);
    assert.equal((await request(server, "PATCH", `${path}/${id}`, "staff", { strengths: "Altered" }, mentorId)).status, 409);
    assert.equal((await request(server, "DELETE", `${path}/${id}`, "staff", undefined, mentorId)).status, 409);
    assert.equal((await request(server, "PATCH", `${path}/${id}/actions/${actionId}`, "staff", { completed: true }, mentorId)).status, 403);
    assert.equal((await request(server, "PATCH", `${path}/${id}/actions/${actionId}`, "admin", { completed: true }, managerId)).status, 400);
    const reviewed = await request(server, "POST", `${path}/${id}/review`, "admin", { reviewNotes: "Reviewed with team." }, managerId);
    assert.equal(reviewed.status, 200);
    assert.equal((reviewed.body as { reviewedById: string }).reviewedById, managerId);
    assert.ok((reviewed.body as { reviewedAt: string }).reviewedAt);
    assert.equal((await request(server, "POST", `${path}/${id}/review`, "admin", {}, managerId)).status, 409);
    assert.equal((await request(server, "PATCH", `${path}/${id}/actions/${actionId}`, "admin", {
      completed: true, completionNotes: "Follow-up complete",
    }, managerId)).status, 200);
    const persisted = await request(server, "GET", `${path}/${id}`, "staff", undefined, mentorId);
    assert.equal((persisted.body as { actions: { completed: boolean }[] }).actions[0].completed, true);
    assert.equal((persisted.body as { observations: { status: string }[] }).observations[0].status, "concern");
    // Demotion is effective even if the test request still advertises the old session role.
    await db.update(usersTable).set({ isVisitMentor: false }).where(eq(usersTable.id, mentorId));
    assert.equal((await request(server, "GET", path, "staff", undefined, mentorId)).status, 403);
    assert.equal((await request(server, "GET", `${path}/${id}`, "staff", undefined, mentorId)).status, 403);
    assert.equal((await request(server, "POST", path, "staff", {}, mentorId)).status, 403);
    assert.equal((await request(server, "PATCH", `${path}/${id}`, "staff", { purpose: "changed" }, mentorId)).status, 403);
    assert.equal((await request(server, "POST", `${path}/${id}/actions`, "staff", {
      observationKey: null, title: "changed", owner: "Lead", dueDate: "2026-10-20",
    }, mentorId)).status, 403);
    const profile = await request(server, "GET", "/auth/user", "staff", undefined, mentorId);
    assert.equal((profile.body as { user: { isVisitMentor: boolean } }).user.isVisitMentor, false);
    await db.update(usersTable).set({ role: "staff" }).where(eq(usersTable.id, managerId));
    assert.equal((await request(server, "GET", path, "admin", undefined, managerId)).status, 403);
    assert.equal((await request(server, "POST", `${path}/${id}/review`, "admin", {}, managerId)).status, 403);
    assert.equal((await request(server, "PATCH", `/auth/staff/${otherId}/visit-mentor`, "admin",
      { isVisitMentor: false }, managerId)).status, 403);
  } finally {
    await db.delete(visitSpotChecksTable).where(inArray(visitSpotChecksTable.id, ids));
    await db.delete(usersTable).where(inArray(usersTable.id, [mentorId, otherId, managerId]));
    await close(server);
  }
});

test("partial checks retain not-applicable answers and no actions through review; designation toggles independently", async () => {
  const server = await listen(), mentorId = randomUUID(), managerId = randomUUID();
  let id: number | undefined;
  try {
    await db.insert(usersTable).values([
      { id: mentorId, role: "staff", isVisitMentor: false, firstName: "Mentor" },
      { id: managerId, role: "admin", isVisitMentor: false, firstName: "Manager" },
    ]);
    const toggle = await request(server, "PATCH", `/auth/staff/${mentorId}/visit-mentor`, "admin",
      { isVisitMentor: true }, managerId);
    assert.equal(toggle.status, 200);
    assert.equal((toggle.body as { isVisitMentor: boolean; role: string }).isVisitMentor, true);
    assert.equal((toggle.body as { role: string }).role, "staff");
    const created = await request(server, "POST", "/visit-spot-checks", "staff", {}, mentorId);
    assert.equal(created.status, 201); id = (created.body as { id: number }).id;
    const checkPath = `/visit-spot-checks/${id}`;
    assert.equal((await request(server, "POST", `${checkPath}/review`, "admin", {}, managerId)).status, 409);
    assert.equal((await request(server, "PATCH", checkPath, "staff", { ...complete(), consentResponse: "no" }, mentorId)).status, 200);
    const ignored = observations();
    ignored[3] = { key: "medications", status: "not_applicable", notes: "" };
    assert.equal((await request(server, "PATCH", checkPath, "staff", { consentNotes: "Client declined", observations: ignored }, mentorId)).status, 200);
    assert.equal((await request(server, "PATCH", checkPath, "staff", {
      observations: ignored, trainingAssessment: "identified", trainingNeeds: [{
        subject: "documentation", carerRequest: "Asked for clearer notes guidance",
        mentorRecommendation: "Supervision on recording practice", actionRequired: "",
      }],
    }, mentorId)).status, 200);
    const submitted = await request(server, "POST", `${checkPath}/submit`, "staff", undefined, mentorId);
    assert.equal(submitted.status, 200);
    assert.equal((submitted.body as { trainingNeeds: { subject: string }[] }).trainingNeeds[0].subject, "documentation");
    assert.equal((submitted.body as { observations: { status: string; notes: string }[] }).observations[3].status, "not_applicable");
    assert.equal((submitted.body as { observations: { status: string; notes: string }[] }).observations[3].notes, "");
    assert.deepEqual((submitted.body as { actions: unknown[] }).actions, []);
    assert.equal((await request(server, "PATCH", checkPath, "staff", { trainingAssessment: "none" }, mentorId)).status, 409);
    assert.equal((await request(server, "POST", `${checkPath}/review`, "admin", {}, managerId)).status, 200);
    const persisted = await request(server, "GET", checkPath, "admin", undefined, managerId);
    assert.deepEqual((persisted.body as { actions: unknown[] }).actions, []);
    const another = await request(server, "POST", "/visit-spot-checks", "staff", {}, mentorId);
    assert.equal(another.status, 201);
    const draftId = (another.body as { id: number }).id;
    assert.equal((await request(server, "DELETE", `/visit-spot-checks/${draftId}`, "staff", undefined, mentorId)).status, 204);
    assert.equal((await request(server, "GET", `/visit-spot-checks/${draftId}`, "staff", undefined, mentorId)).status, 404);
    assert.equal((await request(server, "PATCH", `/auth/staff/${mentorId}/visit-mentor`, "admin",
      { isVisitMentor: false }, managerId)).status, 200);
    assert.equal((await request(server, "POST", "/visit-spot-checks", "staff", {}, mentorId)).status, 403);
  } finally {
    if (id) await db.delete(visitSpotChecksTable).where(eq(visitSpotChecksTable.id, id));
    await db.delete(usersTable).where(inArray(usersTable.id, [mentorId, managerId]));
    await close(server);
  }
});

test("concurrent manager demotion prevents mentor designation even with stale admin session", async () => {
  const server = await listen(), managerId = randomUUID(), targetId = randomUUID();
  try {
    await db.insert(usersTable).values([
      { id: managerId, role: "admin", isVisitMentor: false },
      { id: targetId, role: "staff", isVisitMentor: false },
    ]);
    let pending: ReturnType<typeof request> | undefined;
    await db.transaction(async (tx) => {
      await tx.select().from(usersTable).where(eq(usersTable.id, managerId)).for("update");
      pending = request(server, "PATCH", `/auth/staff/${targetId}/visit-mentor`, "admin",
        { isVisitMentor: true }, managerId);
      await tx.update(usersTable).set({ role: "staff" }).where(eq(usersTable.id, managerId));
    });
    assert.equal((await pending!).status, 403);
    const [target] = await db.select().from(usersTable).where(eq(usersTable.id, targetId));
    assert.equal(target.isVisitMentor, false);
  } finally {
    await db.delete(usersTable).where(inArray(usersTable.id, [managerId, targetId]));
    await close(server);
  }
});

test("monthly aggregate is manager-only, month-scoped and sends no narratives or identifiers to AI", async () => {
  const server = await listen();
  const managerId = randomUUID(), mentorId = randomUUID();
  const ids: number[] = [];
  const secret = `PRIVATE-NARRATIVE-${randomUUID()}`;
  let providerCalls = 0;
  let providerPayload = "";
  try {
    await db.insert(usersTable).values([
      { id: managerId, role: "admin", isVisitMentor: false },
      { id: mentorId, role: "staff", isVisitMentor: true },
    ]);
    for (const [status, submittedAt] of [
      ["submitted", new Date("2026-01-31T23:59:59Z")],
      ["reviewed", new Date("2026-02-01T00:00:00Z")],
      ["draft", new Date("2026-01-05T00:00:00Z")],
    ] as const) {
      const [row] = await db.insert(visitSpotChecksTable).values({
        mentorId, mentorName: secret, staffObserved: secret, clientIdentifier: secret,
        strengths: secret, feedback: secret, purpose: secret, reviewNotes: secret,
        trainingAssessment: "identified", trainingNeeds: [{
          subject: "documentation", carerRequest: secret, mentorRecommendation: secret, actionRequired: secret,
        }],
        observations: keys.map((key) => ({ key, status: key === "safe_practice" ? "concern" as const : "meets_standard" as const, notes: secret })),
        status, submittedAt,
      }).returning();
      ids.push(row.id);
    }
    const [partial] = await db.insert(visitSpotChecksTable).values({
      mentorId, mentorName: secret, status: "submitted", submittedAt: new Date("2026-04-01T00:00:00Z"),
      observations: keys.map((key) => ({ key, status: key === "medications" ? "not_applicable" as const : "pending" as const, notes: "" })),
    }).returning();
    ids.push(partial.id);
    await db.insert(visitSpotCheckActionsTable).values([
      { checkId: ids[0], title: secret, owner: secret, dueDate: "2026-02-01", completionNotes: secret },
      { checkId: ids[1], title: secret, owner: secret, dueDate: "2026-02-01", completed: true },
    ]);
    const path = "/visit-spot-checks/monthly-summary?month=2026-01";
    assert.equal((await request(server, "GET", path, "none")).status, 401);
    assert.equal((await request(server, "GET", path, "staff", undefined, mentorId)).status, 403);
    assert.equal((await request(server, "POST", "/visit-spot-checks/monthly-assessment", "staff", { month: "2026-01" }, mentorId)).status, 403);
    assert.equal((await request(server, "GET", "/visit-spot-checks/monthly-summary?month=bad", "admin", undefined, managerId)).status, 400);
    const january = await request(server, "GET", path, "admin", undefined, managerId);
    assert.equal(january.status, 200);
    const summary = january.body as { checks: { total: number; submitted: number }; observations: { key: string; concern: number }[]; actions: { open: number } };
    assert.equal(summary.checks.total, 1);
    assert.equal(summary.checks.submitted, 1);
    assert.equal(summary.observations.find((row) => row.key === "safe_practice")?.concern, 1);
    assert.equal(summary.actions.open, 1);
    const april = await request(server, "GET", "/visit-spot-checks/monthly-summary?month=2026-04", "admin", undefined, managerId);
    assert.equal(april.status, 200);
    const partialSummary = april.body as { checks: { total: number }; observations: { key: string; meets_standard: number; not_applicable: number }[] };
    assert.equal(partialSummary.checks.total, 1);
    assert.equal(partialSummary.observations.find((row) => row.key === "safe_practice")?.meets_standard, 0);
    assert.equal(partialSummary.observations.find((row) => row.key === "medications")?.not_applicable, 1);
    assert.ok(!JSON.stringify(january.body).includes(secret));
    assert.ok(!JSON.stringify(january.body).includes(mentorId));
    assert.ok(!JSON.stringify(january.body).includes(String(ids[0])));
    const empty = await request(server, "GET", "/visit-spot-checks/monthly-summary?month=2026-03", "admin", undefined, managerId);
    assert.equal((empty.body as { checks: { total: number } }).checks.total, 0);
    assert.equal((await request(server, "POST", "/visit-spot-checks/monthly-assessment", "admin", { month: "2026-03" }, managerId)).status, 422);
    const provider = mock.method(openai.chat.completions, "create", async (args: unknown) => {
      providerCalls++;
      providerPayload = JSON.stringify(args);
      return { choices: [{ finish_reason: "stop", message: { content: JSON.stringify({
        overview: "1 check", strengths: [], recurringConcerns: ["1 safe_practice concern"],
        trainingNeeds: ["1 documentation subject"], recommendedActions: ["Review aggregate concern"],
      }) } }] };
    });
    try {
      const result = await request(server, "POST", "/visit-spot-checks/monthly-assessment", "admin", { month: "2026-01" }, managerId);
      assert.equal(result.status, 200);
      assert.equal(providerCalls, 1);
      assert.ok(!providerPayload.includes(secret));
      assert.ok(!providerPayload.includes(mentorId));
      assert.ok(!providerPayload.includes(String(ids[0])));
      const call = JSON.parse(providerPayload) as {
        response_format: { type: string; json_schema: { strict: boolean; schema: {
          required: string[]; additionalProperties: boolean; properties: Record<string, { type: string; items?: { type: string } }>;
        } } };
      };
      assert.equal(call.response_format.type, "json_schema");
      assert.equal(call.response_format.json_schema.strict, true);
      assert.equal(call.response_format.json_schema.schema.additionalProperties, false);
      assert.deepEqual(call.response_format.json_schema.schema.required,
        ["overview", "strengths", "recurringConcerns", "trainingNeeds", "recommendedActions"]);
      assert.deepEqual(Object.keys(call.response_format.json_schema.schema.properties), call.response_format.json_schema.schema.required);
      for (const key of call.response_format.json_schema.schema.required.slice(1)) {
        assert.equal(call.response_format.json_schema.schema.properties[key].type, "array");
        assert.equal(call.response_format.json_schema.schema.properties[key].items?.type, "string");
      }
      assert.equal((result.body as { summary: { checks: { total: number } } }).summary.checks.total, 1);
      assert.equal((await request(server, "POST", "/visit-spot-checks/monthly-assessment", "admin", { month: "2026-03" }, managerId)).status, 422);
      assert.equal(providerCalls, 1);
      provider.mock.mockImplementation(async () => ({ choices: [{ finish_reason: "stop", message: {
        content: JSON.stringify({ overview: "Incomplete" }),
      } }] }) as never);
      assert.equal((await request(server, "POST", "/visit-spot-checks/monthly-assessment", "admin",
        { month: "2026-01" }, managerId)).status, 502, "invalid AI response must not become a fake report");
    } finally { provider.mock.restore(); }
    await db.update(usersTable).set({ role: "staff" }).where(eq(usersTable.id, managerId));
    assert.equal((await request(server, "GET", path, "admin", undefined, managerId)).status, 403);
  } finally {
    await db.delete(visitSpotChecksTable).where(inArray(visitSpotChecksTable.id, ids));
    await db.delete(usersTable).where(inArray(usersTable.id, [managerId, mentorId]));
    await close(server);
  }
});