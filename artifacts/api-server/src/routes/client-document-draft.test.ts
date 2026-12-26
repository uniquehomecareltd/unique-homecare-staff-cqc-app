import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { mock } from "node:test";
import { eq } from "drizzle-orm";
import { db, clientProfilesTable, clientSourceDocumentsTable, clientDocumentDraftsTable, clientProfileSharesTable, clientsTable, careDetailKeys, usersTable } from "@workspace/db";
import { openai } from "@workspace/integrations-openai-ai-server";
import { close, listen, request } from "../test/authenticated-request";
import { draftFailureMessage } from "../lib/clientDocumentDraft";

test("draft errors expose only safe categories, never provider payloads", () => {
  assert.match(draftFailureMessage({ name: "APIConnectionTimeoutError", message: "private source" }), /timed out/);
  assert.match(draftFailureMessage({ status: 503, message: "private source" }), /unavailable/);
  assert.doesNotMatch(draftFailureMessage(new Error("private source")), /private source/);
});

test("bounded checkpoints resume without replay, fail ambiguous interrupted calls, and reset on source changes", async () => {
  const manager = randomUUID(), profileId = randomUUID(), sourceId = randomUUID();
  const server = await listen();
  const ai = mock.method(openai.chat.completions, "create", async () => ({
    choices: [{ finish_reason: "stop", message: { content: JSON.stringify({
      suggestions: [{ section: "carePlan", text: "Synthetic planned support.", sourceRefs: [`document:${sourceId}`] }],
      flags: [],
    }) } }],
  }) as Awaited<ReturnType<typeof openai.chat.completions.create>>);
  try {
    await db.insert(usersTable).values({ id: manager, role: "admin" });
    await db.insert(clientProfilesTable).values({ id: profileId, name: "Synthetic checkpoints", status: "reviewed" });
    await db.insert(clientSourceDocumentsTable).values({
      id: sourceId, clientId: profileId, objectKey: randomUUID(), fileName: "synthetic.pdf",
      fileSize: 150000, contentType: "application/pdf", scanStatus: "clean",
      extractedText: "Synthetic planned support requires consent. ".repeat(4000),
    });
    const path = `/client-profiles/${profileId}/document-draft`;
    const first = await request(server, "PUT", path, "admin", {
      enabled: true, acknowledgeConfidentialAI: true, version: 0,
    }, manager);
    assert.equal(ai.mock.callCount(), 1);
    assert.equal((first.body as { completedPasses: number }).completedPasses, 1);
    assert.deepEqual((first.body as { suggestions: unknown[] }).suggestions, []);
    await request(server, "GET", path, "admin", undefined, manager);
    assert.equal(ai.mock.callCount(), 2);
    assert.notDeepEqual(ai.mock.calls[0].arguments[0], ai.mock.calls[1].arguments[0]);
    await db.update(clientDocumentDraftsTable).set({
      status: "running", leaseToken: randomUUID(), leaseUntil: new Date(Date.now() + 60_000),
    }).where(eq(clientDocumentDraftsTable.profileId, profileId));
    await request(server, "GET", path, "admin", undefined, manager);
    assert.equal(ai.mock.callCount(), 2, "a live lease prevents concurrent processing");
    await db.update(clientDocumentDraftsTable).set({
      leaseUntil: new Date(0), passAttempts: 1,
    }).where(eq(clientDocumentDraftsTable.profileId, profileId));
    const interrupted = await request(server, "GET", path, "admin", undefined, manager);
    assert.equal((interrupted.body as { status: string }).status, "failed");
    assert.equal((interrupted.body as { completedPasses: number }).completedPasses, 2);
    assert.equal(ai.mock.callCount(), 2, "unknown provider outcomes are not automatically replayed");
    await request(server, "POST", `${path}/retry`, "admin", {
      version: (interrupted.body as { version: number }).version,
    }, manager);
    assert.equal(ai.mock.callCount(), 3);
    let [saved] = await db.select().from(clientDocumentDraftsTable).where(eq(clientDocumentDraftsTable.profileId, profileId));
    assert.equal(saved.completedPasses, 3);
    await db.update(clientSourceDocumentsTable).set({
      extractedText: "Changed synthetic support evidence. ".repeat(5000),
    }).where(eq(clientSourceDocumentsTable.id, sourceId));
    await request(server, "GET", path, "admin", undefined, manager);
    [saved] = await db.select().from(clientDocumentDraftsTable).where(eq(clientDocumentDraftsTable.profileId, profileId));
    assert.equal(saved.completedPasses, 1);
    assert.equal(saved.intermediate.length, 1);
    await db.update(usersTable).set({ role: "staff" }).where(eq(usersTable.id, manager));
    const before = ai.mock.callCount();
    await request(server, "GET", path, "admin", undefined, manager);
    assert.equal(ai.mock.callCount(), before, "demotion prevents the next outbound call");
  } finally {
    ai.mock.restore();
    await db.delete(clientProfilesTable).where(eq(clientProfilesTable.id, profileId));
    await db.delete(usersTable).where(eq(usersTable.id, manager));
    await close(server);
  }
});

test("a malformed response cannot trigger correction after consent is revoked", async () => {
  const manager = randomUUID(), profileId = randomUUID(), sourceId = randomUUID();
  const server = await listen();
  const ai = mock.method(openai.chat.completions, "create", async () => {
    await db.update(clientDocumentDraftsTable).set({ enabled: 0 })
      .where(eq(clientDocumentDraftsTable.profileId, profileId));
    return { choices: [{ finish_reason: "stop", message: { content: "{private source" } }] } as Awaited<ReturnType<typeof openai.chat.completions.create>>;
  });
  try {
    await db.insert(usersTable).values({ id: manager, role: "admin" });
    await db.insert(clientProfilesTable).values({ id: profileId, name: "Synthetic consent revocation", status: "reviewed" });
    await db.insert(clientSourceDocumentsTable).values({
      id: sourceId, clientId: profileId, objectKey: randomUUID(), fileName: "plan.pdf",
      fileSize: 100, contentType: "application/pdf", scanStatus: "clean", extractedText: "Synthetic support.",
    });
    await request(server, "PUT", `/client-profiles/${profileId}/document-draft`, "admin",
      { enabled: true, acknowledgeConfidentialAI: true, version: 0 }, manager);
    assert.equal(ai.mock.callCount(), 1, "no correction call after revocation");
    const [persisted] = await db.select().from(clientDocumentDraftsTable)
      .where(eq(clientDocumentDraftsTable.profileId, profileId));
    assert.equal(persisted.enabled, 0);
    assert.deepEqual(persisted.suggestions, []);
  } finally {
    ai.mock.restore();
    await db.delete(clientProfilesTable).where(eq(clientProfilesTable.id, profileId));
    await db.delete(usersTable).where(eq(usersTable.id, manager));
    await close(server);
  }
});

for (const changed of ["role", "source", "lease"] as const) {
  test(`a malformed response cannot trigger correction after ${changed} changes`, async () => {
    const manager = randomUUID(), profileId = randomUUID(), sourceId = randomUUID();
    const server = await listen();
    const ai = mock.method(openai.chat.completions, "create", async () => {
      if (changed === "role") await db.update(usersTable).set({ role: "staff" }).where(eq(usersTable.id, manager));
      if (changed === "source") await db.update(clientSourceDocumentsTable).set({
        extractedText: "Changed synthetic evidence.",
      }).where(eq(clientSourceDocumentsTable.id, sourceId));
      if (changed === "lease") await db.update(clientDocumentDraftsTable).set({
        leaseUntil: new Date(0),
      }).where(eq(clientDocumentDraftsTable.profileId, profileId));
      return { choices: [{ finish_reason: "stop", message: { content: "invalid" } }] } as Awaited<ReturnType<typeof openai.chat.completions.create>>;
    });
    try {
      await db.insert(usersTable).values({ id: manager, role: "admin" });
      await db.insert(clientProfilesTable).values({ id: profileId, name: "Synthetic authority check", status: "reviewed" });
      await db.insert(clientSourceDocumentsTable).values({
        id: sourceId, clientId: profileId, objectKey: randomUUID(), fileName: "synthetic.pdf",
        fileSize: 100, contentType: "application/pdf", scanStatus: "clean", extractedText: "Synthetic evidence.",
      });
      await request(server, "PUT", `/client-profiles/${profileId}/document-draft`, "admin",
        { enabled: true, acknowledgeConfidentialAI: true, version: 0 }, manager);
      assert.equal(ai.mock.callCount(), 1);
      const [saved] = await db.select().from(clientDocumentDraftsTable).where(eq(clientDocumentDraftsTable.profileId, profileId));
      assert.deepEqual(saved.suggestions, []);
      assert.equal(saved.status, "failed");
    } finally {
      ai.mock.restore();
      await db.delete(clientProfilesTable).where(eq(clientProfilesTable.id, profileId));
      await db.delete(usersTable).where(eq(usersTable.id, manager));
      await close(server);
    }
  });
}

test("invalid format and unknown citation get one bounded correction attempt; repeated failure is safe and retryable", async () => {
  const manager = randomUUID(), profileId = randomUUID(), sourceId = randomUUID();
  const server = await listen();
  let mode: "repair" | "fail" = "repair";
  const ai = mock.method(openai.chat.completions, "create", async () => {
    const count = ai.mock.callCount() + 1;
    const content = mode === "repair" && count === 2
      ? JSON.stringify({ suggestions: [{ section: "carePlan", text: "Documented support.", sourceRefs: [`document:${sourceId}`] }], flags: [] })
      : count === 1 ? JSON.stringify({ suggestions: [{ section: "private source", text: "private source", sourceRefs: [`document:${sourceId}`] }], flags: [] })
      : JSON.stringify({ suggestions: [{ section: "carePlan", text: "private source", sourceRefs: ["document:unverified"] }], flags: [] });
    return { choices: [{ finish_reason: "stop", message: { content } }] } as Awaited<ReturnType<typeof openai.chat.completions.create>>;
  });
  try {
    await db.insert(usersTable).values({ id: manager, role: "admin" });
    await db.insert(clientProfilesTable).values({ id: profileId, name: "Synthetic draft repair", status: "reviewed" });
    await db.insert(clientSourceDocumentsTable).values({
      id: sourceId, clientId: profileId, objectKey: randomUUID(), fileName: "plan.pdf",
      fileSize: 100, contentType: "application/pdf", scanStatus: "clean", extractedText: "Documented support.",
    });
    const path = `/client-profiles/${profileId}/document-draft`;
    await request(server, "PUT", path, "admin", { enabled: true, acknowledgeConfidentialAI: true, version: 0 }, manager);
    const ready = await request(server, "GET", path, "admin", undefined, manager);
    assert.equal((ready.body as { status: string }).status, "ready");
    assert.equal(ai.mock.callCount(), 2);
    const schemaCall = ai.mock.calls[0].arguments[0] as unknown as {
      response_format: { type: string; json_schema: { strict: boolean; schema: {
        additionalProperties: boolean; required: string[]; properties: {
          suggestions: { items: { additionalProperties: boolean; properties: {
            section: { enum: string[] }; sourceRefs: { items: { enum: string[] } };
          } } };
          flags: { items: { additionalProperties: boolean; properties: {
            sourceRefs: { items: { enum: string[] } };
          } } };
        };
      } } };
    };
    assert.equal(schemaCall.response_format.type, "json_schema");
    assert.equal(schemaCall.response_format.json_schema.strict, true);
    const contract = schemaCall.response_format.json_schema.schema;
    assert.equal(contract.additionalProperties, false);
    assert.deepEqual(contract.required, ["suggestions", "flags"]);
    assert.equal(contract.properties.suggestions.items.additionalProperties, false);
    assert.ok(contract.properties.suggestions.items.properties.section.enum.includes("carePlan"));
    assert.ok(!contract.properties.suggestions.items.properties.section.enum.includes("careNeeds"),
      "unlinked care details must not enter the provider contract");
    assert.deepEqual(contract.properties.suggestions.items.properties.sourceRefs.items.enum, [`document:${sourceId}`]);
    assert.deepEqual(contract.properties.flags.items.properties.sourceRefs.items.enum, [`document:${sourceId}`]);
    const correction = (ai.mock.calls[1].arguments[0] as { messages: { content: string }[] }).messages[0].content;
    assert.match(correction, /suggestions\.section:invalid_value/);
    assert.doesNotMatch(correction, /private source/);
    mode = "fail";
    const version = (ready.body as { version: number }).version;
    const retry = await request(server, "POST", `${path}/retry`, "admin", { version }, manager);
    assert.equal(retry.status, 409, "ready drafts cannot be retried");
    await db.update(clientDocumentDraftsTable).set({ status: "failed" }).where(eq(clientDocumentDraftsTable.profileId, profileId));
    const failed = await request(server, "POST", `${path}/retry`, "admin", { version }, manager);
    assert.equal(failed.status, 200);
    assert.equal((failed.body as { status: string }).status, "failed");
    assert.match((failed.body as { error: string }).error, /citations that could not be verified/);
    assert.doesNotMatch(JSON.stringify(failed.body), /private source|unverified/);
    assert.equal(ai.mock.callCount(), 4);
  } finally {
    ai.mock.restore();
    await db.delete(clientProfilesTable).where(eq(clientProfilesTable.id, profileId));
    await db.delete(usersTable).where(eq(usersTable.id, manager));
    await close(server);
  }
});

test("refusal and exhausted completion budget do not retry or publish partial drafts", async () => {
  for (const finish of ["refusal", "length"] as const) {
    const manager = randomUUID(), profileId = randomUUID(), sourceId = randomUUID();
    const server = await listen();
    const ai = mock.method(openai.chat.completions, "create", async () => ({
      choices: [{ finish_reason: finish === "length" ? "length" : "stop",
        message: { content: "{\"suggestions\":[]", refusal: finish === "refusal" ? "private source" : null } }],
    }) as Awaited<ReturnType<typeof openai.chat.completions.create>>);
    try {
      await db.insert(usersTable).values({ id: manager, role: "admin" });
      await db.insert(clientProfilesTable).values({ id: profileId, name: "Synthetic incomplete response", status: "reviewed" });
      await db.insert(clientSourceDocumentsTable).values({
        id: sourceId, clientId: profileId, objectKey: randomUUID(), fileName: "plan.pdf",
        fileSize: 100, contentType: "application/pdf", scanStatus: "clean", extractedText: "Synthetic support.",
      });
      const result = await request(server, "PUT", `/client-profiles/${profileId}/document-draft`, "admin",
        { enabled: true, acknowledgeConfidentialAI: true, version: 0 }, manager);
      assert.equal(ai.mock.callCount(), 1);
      assert.equal((result.body as { status: string }).status, "failed");
      assert.match((result.body as { error: string }).error,
        finish === "refusal" ? /declined/ : /output limit/);
      assert.doesNotMatch(JSON.stringify(result.body), /private source/);
      const [draft] = await db.select().from(clientDocumentDraftsTable)
        .where(eq(clientDocumentDraftsTable.profileId, profileId));
      assert.deepEqual(draft.suggestions, []);
    } finally {
      ai.mock.restore();
      await db.delete(clientProfilesTable).where(eq(clientProfilesTable.id, profileId));
      await db.delete(usersTable).where(eq(usersTable.id, manager));
      await close(server);
    }
  }
});

test("long clean PDF text uses all bounded passes, including the last instruction, before a cited draft is published", async () => {
  const manager = randomUUID(), profileId = randomUUID(), sourceId = randomUUID();
  const server = await listen();
  const ai = mock.method(openai.chat.completions, "create", async () => ({
    choices: [{ finish_reason: "stop", message: { content: JSON.stringify({
      suggestions: [{ section: "carePlan", text: "Synthetic reviewed support instructions.", sourceRefs: [`document:${sourceId}`] }],
      flags: [],
    }) } }],
  }) as Awaited<ReturnType<typeof openai.chat.completions.create>>);
  try {
    await db.insert(usersTable).values({ id: manager, role: "admin" });
    await db.insert(clientProfilesTable).values({ id: profileId, name: "Synthetic long plan", status: "reviewed" });
    await db.insert(clientSourceDocumentsTable).values({
      id: sourceId, clientId: profileId, objectKey: randomUUID(), fileName: "large.pdf",
      fileSize: 150000, contentType: "application/pdf", scanStatus: "clean",
      extractedText: `${"Planned support requires consent. ".repeat(4300)}FINAL INSTRUCTION: stop if refused.`,
    });
    const path = `/client-profiles/${profileId}/document-draft`;
    assert.equal((await request(server, "PUT", path, "admin", {
      enabled: true, acknowledgeConfidentialAI: true, version: 0,
    }, manager)).status, 200);
    let result = await request(server, "GET", path, "admin", undefined, manager);
    for (let i = 0; i < 65 && (result.body as { status: string }).status === "pending"; i++) {
      assert.deepEqual((result.body as { suggestions: unknown[] }).suggestions, []);
      result = await request(server, "GET", path, "admin", undefined, manager);
    }
    assert.equal((result.body as { status: string }).status, "ready", JSON.stringify(result.body));
    assert.ok(ai.mock.callCount() > 2);
    assert.ok(ai.mock.calls.some(call => JSON.stringify(call.arguments).includes("FINAL INSTRUCTION: stop if refused.")));
    assert.ok(ai.mock.calls.slice(0, -1).every(call => JSON.stringify(call.arguments[0]).length < 27_000));
  } finally {
    ai.mock.restore();
    await db.delete(clientProfilesTable).where(eq(clientProfilesTable.id, profileId));
    await db.delete(usersTable).where(eq(usersTable.id, manager));
    await close(server);
  }
});

test("more than 24k of complete part notes are synthesized without replaying completed nodes", async () => {
  const manager = randomUUID(), profileId = randomUUID(), sourceId = randomUUID();
  const server = await listen();
  let synthesisCalls = 0;
  const ai = mock.method(openai.chat.completions, "create", async (input: { messages: { content: unknown }[] }) => {
    const data = JSON.parse(String(input.messages[1].content)) as {
      documents?: { part: number; totalParts: number }[];
      partNotes?: { result: { suggestions: { text: string }[] } }[];
    };
    if (data.partNotes) synthesisCalls++;
    const text = data.documents
      ? `PART ${data.documents[0].part} OF ${data.documents[0].totalParts}: ${"Synthetic planned support. ".repeat(100)}`
      : `Combined ${data.partNotes!.length} numbered notes. Last: ${data.partNotes!.at(-1)!.result.suggestions[0].text.slice(0, 70)}`;
    return { choices: [{ finish_reason: "stop", message: { content: JSON.stringify({
      suggestions: [{ section: "carePlan", text, sourceRefs: [`document:${sourceId}`] }], flags: [],
    }) } }] } as Awaited<ReturnType<typeof openai.chat.completions.create>>;
  });
  try {
    await db.insert(usersTable).values({ id: manager, role: "admin" });
    await db.insert(clientProfilesTable).values({ id: profileId, name: "Synthetic bounded synthesis", status: "reviewed" });
    await db.insert(clientSourceDocumentsTable).values({
      id: sourceId, clientId: profileId, objectKey: randomUUID(), fileName: "synthetic.pdf",
      fileSize: 400000, contentType: "application/pdf", scanStatus: "clean",
      extractedText: `${"Synthetic planned support. ".repeat(14000)}FINAL SYNTHETIC INSTRUCTION.`,
    });
    const path = `/client-profiles/${profileId}/document-draft`;
    await request(server, "PUT", path, "admin", { enabled: true, acknowledgeConfidentialAI: true, version: 0 }, manager);
    let state = (await request(server, "GET", path, "admin", undefined, manager)).body as { status: string; suggestions: unknown[]; version: number };
    let resumedSynthesis = false;
    for (let i = 0; i < 70 && state.status === "pending"; i++) {
      assert.deepEqual(state.suggestions, []);
      const [checkpoint] = await db.select().from(clientDocumentDraftsTable)
        .where(eq(clientDocumentDraftsTable.profileId, profileId));
      if (!resumedSynthesis && checkpoint.intermediate.some(note => note.stage === 1)) {
        resumedSynthesis = true;
        const before = ai.mock.callCount();
        await db.update(clientDocumentDraftsTable).set({
          status: "running", leaseToken: randomUUID(), leaseUntil: new Date(0), passAttempts: 1,
        }).where(eq(clientDocumentDraftsTable.profileId, profileId));
        const interrupted = await request(server, "GET", path, "admin", undefined, manager);
        assert.equal((interrupted.body as { status: string }).status, "failed");
        assert.equal(ai.mock.callCount(), before, "unknown synthesis call is not replayed automatically");
        state = (await request(server, "POST", `${path}/retry`, "admin", {
          version: (interrupted.body as { version: number }).version,
        }, manager)).body as typeof state;
        continue;
      }
      state = (await request(server, "GET", path, "admin", undefined, manager)).body as typeof state;
    }
    assert.equal(state.status, "ready");
    assert.ok(resumedSynthesis);
    assert.ok(synthesisCalls > 1, "oversized notes require at least one checkpointed reduction and a final synthesis");
    assert.ok(ai.mock.calls.some(call => JSON.stringify(call.arguments[0]).includes("FINAL SYNTHETIC INSTRUCTION.")));
    const sourceCalls = ai.mock.calls.filter(call => {
      const data = JSON.parse(String((call.arguments[0] as { messages: { content: string }[] }).messages[1].content));
      return !!data.documents;
    });
    assert.ok(sourceCalls.length >= 10);
    assert.equal(new Set(sourceCalls.map(call =>
      JSON.parse(String((call.arguments[0] as { messages: { content: string }[] }).messages[1].content)).documents[0].part)).size,
      sourceCalls.length, "checkpointed source passes are not replayed");
    const synthesisInputs = ai.mock.calls.filter(call => {
      const data = JSON.parse(String((call.arguments[0] as { messages: { content: string }[] }).messages[1].content));
      return !!data.partNotes;
    }).map(call => String((call.arguments[0] as { messages: { content: string }[] }).messages[1].content));
    assert.equal(new Set(synthesisInputs).size, synthesisInputs.length,
      "completed synthesis nodes are never replayed after explicit retry");
  } finally {
    ai.mock.restore();
    await db.delete(clientProfilesTable).where(eq(clientProfilesTable.id, profileId));
    await db.delete(usersTable).where(eq(usersTable.id, manager));
    await close(server);
  }
});

test("revoked document-draft consent stops the next large-plan AI pass and publishes no partial suggestions", async () => {
  const manager = randomUUID(), profileId = randomUUID(), sourceId = randomUUID();
  const server = await listen();
  const ai = mock.method(openai.chat.completions, "create", async () => {
    await db.update(clientDocumentDraftsTable).set({ enabled: 0 })
      .where(eq(clientDocumentDraftsTable.profileId, profileId));
    return { choices: [{ finish_reason: "stop", message: { content: JSON.stringify({
      suggestions: [{ section: "carePlan", text: "Synthetic support.", sourceRefs: [`document:${sourceId}`] }],
      flags: [],
    }) } }] } as Awaited<ReturnType<typeof openai.chat.completions.create>>;
  });
  try {
    await db.insert(usersTable).values({ id: manager, role: "admin" });
    await db.insert(clientProfilesTable).values({ id: profileId, name: "Synthetic revoked draft", status: "reviewed" });
    await db.insert(clientSourceDocumentsTable).values({
      id: sourceId, clientId: profileId, objectKey: randomUUID(), fileName: "large.pdf",
      fileSize: 150000, contentType: "application/pdf", scanStatus: "clean",
      extractedText: `${"Planned support requires consent. ".repeat(4300)}FINAL INSTRUCTION: stop if refused.`,
    });
    const result = await request(server, "PUT", `/client-profiles/${profileId}/document-draft`, "admin", {
      enabled: true, acknowledgeConfidentialAI: true, version: 0,
    }, manager);
    assert.equal(result.status, 200);
    assert.equal(ai.mock.callCount(), 1, "no further source text leaves after revoked consent");
    const [persisted] = await db.select().from(clientDocumentDraftsTable)
      .where(eq(clientDocumentDraftsTable.profileId, profileId));
    assert.equal(persisted.enabled, 0);
    assert.deepEqual(persisted.suggestions, []);
  } finally {
    ai.mock.restore();
    await db.delete(clientProfilesTable).where(eq(clientProfilesTable.id, profileId));
    await db.delete(usersTable).where(eq(usersTable.id, manager));
    await close(server);
  }
});

test("confidential draft requires fresh manager opt-in and clean owned source; approval is versioned, explicit and cited", async () => {
  const manager = randomUUID(), staff = randomUUID(), profileId = randomUUID(), foreignId = randomUUID();
  const sourceId = randomUUID(), otherId = randomUUID();
  const server = await listen();
  const ai = mock.method(openai.chat.completions, "create", async () => ({
    choices: [{ finish_reason: "stop", message: { content: JSON.stringify({
      suggestions: [{ section: "carePlan", text: "Plan says to offer support.", sourceRefs: [`document:${sourceId}`] }],
      flags: [{ kind: "missing", text: "No log proves support was provided.", sourceRefs: [] }],
    }) } }],
  }) as Awaited<ReturnType<typeof openai.chat.completions.create>>);
  try {
    await db.insert(usersTable).values([{ id: manager, role: "admin" }, { id: staff, role: "staff" }]);
    await db.insert(clientProfilesTable).values([
      { id: profileId, name: "Synthetic client", status: "reviewed",
        sections: { atAGlance: "", aboutMe: "", carePlan: "Existing reviewed instruction.",
          dailyRoutines: "", healthMedication: "", risksSafeguarding: "", contacts: "", documentsReviews: "" } },
      { id: foreignId, name: "Another synthetic client", status: "reviewed" },
    ]);
    await db.insert(clientSourceDocumentsTable).values([
      { id: sourceId, clientId: profileId, objectKey: randomUUID(),
        fileName: "plan.pdf", fileSize: 100, contentType: "application/pdf",
        scanStatus: "pending", extractedText: null },
      { id: otherId, clientId: foreignId, objectKey: randomUUID(),
        fileName: "foreign.pdf", fileSize: 100, contentType: "application/pdf",
        scanStatus: "clean", extractedText: "Another client's private document." },
    ]);
    const path = `/client-profiles/${profileId}/document-draft`;
    assert.equal((await request(server, "GET", path, "staff", undefined, staff)).status, 403);
    assert.equal((await request(server, "GET", path, "admin", undefined, manager)).status, 200);
    assert.equal(ai.mock.callCount(), 0);
    assert.equal((await request(server, "PUT", path, "admin", {
      enabled: true, acknowledgeConfidentialAI: false, version: 0,
    }, manager)).status, 400);
    const enabled = await request(server, "PUT", path, "admin", {
      enabled: true, acknowledgeConfidentialAI: true, version: 0,
    }, manager);
    assert.equal(enabled.status, 200, JSON.stringify(enabled.body));
    assert.equal((enabled.body as { status: string }).status, "blocked");
    assert.equal(ai.mock.callCount(), 0, "quarantined source never reaches provider");
    const revoked = await request(server, "PUT", path, "admin", {
      enabled: false, acknowledgeConfidentialAI: false, version: 1,
    }, manager);
    assert.equal(revoked.status, 200);
    await db.update(clientSourceDocumentsTable).set({
      scanStatus: "clean", scannedAt: new Date(), extractedText: "Offer support at mealtimes. This is planned care.",
    }).where(eq(clientSourceDocumentsTable.id, sourceId));
    assert.equal((await request(server, "GET", path, "admin", undefined, manager)).status, 200);
    assert.equal(ai.mock.callCount(), 0, "a clean scan after revocation cannot send data");
    assert.equal((await request(server, "PUT", path, "admin", {
      enabled: true, acknowledgeConfidentialAI: true, version: 2,
    }, manager)).status, 200);
    const ready = await request(server, "GET", path, "admin", undefined, manager);
    assert.equal(ready.status, 200, JSON.stringify(ready.body));
    assert.equal((ready.body as { status: string }).status, "ready");
    assert.equal(ai.mock.callCount(), 1);
    assert.doesNotMatch(JSON.stringify(ai.mock.calls[0].arguments), /Another client's private document/);
    const draft = ready.body as { version: number; profileVersion: number; suggestions: { section: string }[] };
    assert.equal(draft.suggestions[0].section, "carePlan");
    assert.equal((await request(server, "POST", `${path}/approve`, "staff", {
      version: draft.version, profileVersion: draft.profileVersion, sections: ["carePlan"],
    }, staff)).status, 403);
    assert.equal((await request(server, "POST", `${path}/approve`, "admin", {
      version: draft.version, profileVersion: draft.profileVersion + 1, sections: ["carePlan"],
    }, manager)).status, 409);
    await db.update(clientSourceDocumentsTable).set({ scanStatus: "pending" })
      .where(eq(clientSourceDocumentsTable.id, sourceId));
    assert.equal((await request(server, "POST", `${path}/approve`, "admin", {
      version: draft.version, profileVersion: draft.profileVersion, sections: ["carePlan"],
    }, manager)).status, 409, "a newly quarantined document cannot be approved");
    await db.update(clientSourceDocumentsTable).set({
      scanStatus: "clean", extractedText: "Revised planned support; the prior suggestion is stale.",
    }).where(eq(clientSourceDocumentsTable.id, sourceId));
    assert.equal((await request(server, "POST", `${path}/approve`, "admin", {
      version: draft.version, profileVersion: draft.profileVersion, sections: ["carePlan"],
    }, manager)).status, 409, "a changed source cannot be approved without regeneration");
    const refreshed = await request(server, "GET", path, "admin", undefined, manager);
    assert.equal((refreshed.body as { status: string }).status, "ready");
    assert.equal(ai.mock.callCount(), 2);
    const approved = await request(server, "POST", `${path}/approve`, "admin", {
      version: draft.version, profileVersion: draft.profileVersion, sections: ["carePlan"],
    }, manager);
    assert.equal(approved.status, 200, JSON.stringify(approved.body));
    const text = ((approved.body as { profile: { sections: { carePlan: string } } }).profile.sections.carePlan);
    assert.match(text, /^Existing reviewed instruction\./);
    assert.match(text, /Document review suggestion \(document:/);
    assert.equal((text.match(/Document review suggestion \(/g) ?? []).length, 1);
    assert.equal((approved.body as { draft: { status: string } }).draft.status, "rejected",
      "approval response must not offer an immediately regenerated proposal");
    const afterApproval = await request(server, "GET", path, "admin", undefined, manager);
    assert.equal(afterApproval.status, 200);
    assert.equal((afterApproval.body as { status: string }).status, "rejected",
      "reload with unchanged source after approval remains terminal");
    assert.equal(ai.mock.callCount(), 2, "approval itself must not invoke AI again");
    assert.equal((await request(server, "POST", `${path}/approve`, "admin", {
      version: draft.version, profileVersion: draft.profileVersion, sections: ["carePlan"],
    }, manager)).status, 409, "approval cannot replay");
    assert.equal(ai.mock.callCount(), 2);
    const applied = (approved.body as { profile: { version: number; sections: Record<string, string> } }).profile;
    await db.update(clientProfilesTable).set({
      sections: { ...applied.sections, aboutMe: "A separate later manager edit." } as typeof clientProfilesTable.$inferSelect["sections"],
      version: applied.version + 1,
    })
      .where(eq(clientProfilesTable.id, profileId));
    const afterRealEdit = await request(server, "GET", path, "admin", undefined, manager);
    assert.equal((afterRealEdit.body as { status: string }).status, "ready",
      "a subsequent distinct profile edit can prepare a new proposal");
    assert.equal(ai.mock.callCount(), 3);
  } finally {
    ai.mock.restore();
    await db.delete(clientProfilesTable).where(eq(clientProfilesTable.id, profileId));
    await db.delete(clientProfilesTable).where(eq(clientProfilesTable.id, foreignId));
    await db.delete(usersTable).where(eq(usersTable.id, manager));
    await db.delete(usersTable).where(eq(usersTable.id, staff));
    await close(server);
  }
});

test("linked care details receive independent cited suggestions without clearing unsupported or existing fields", async () => {
  const manager = randomUUID(), profileId = randomUUID(), sourceId = randomUUID();
  const server = await listen();
  const suggestions = careDetailKeys.slice(0, -1).map((section) => ({
    section, text: `Synthetic documented ${section} support.`, sourceRefs: [`document:${sourceId}`],
  }));
  const ai = mock.method(openai.chat.completions, "create", async () => ({
    choices: [{ finish_reason: "stop", message: { content: JSON.stringify({
      suggestions: ai.mock.callCount() >= 1 ? [
        ...suggestions, { section: "risksInstructions", text: "Synthetic documented risk mitigation.", sourceRefs: [`document:${sourceId}`] },
      ] : suggestions,
      flags: ai.mock.callCount() >= 1 ? [] :
        [{ kind: "missing", text: "Risks and instructions are not documented.", sourceRefs: [] }],
    }) } }],
  }) as Awaited<ReturnType<typeof openai.chat.completions.create>>);
  let careId: number | undefined;
  try {
    await db.insert(usersTable).values({ id: manager, role: "admin" });
    const [care] = await db.insert(clientsTable).values({
      reference: `SYN-${randomUUID()}`, name: "Synthetic linked client",
      careNeeds: "Existing reviewed care instruction.", risksInstructions: "Existing reviewed risk instruction.",
    }).returning();
    careId = care.id;
    await db.insert(clientProfilesTable).values({
      id: profileId, name: "Synthetic linked profile", status: "reviewed",
    });
    await db.insert(clientProfileSharesTable).values({ profileId, careClientId: care.id });
    await db.insert(clientSourceDocumentsTable).values({
      id: sourceId, clientId: profileId, objectKey: randomUUID(), fileName: "synthetic.pdf",
      fileSize: 100, contentType: "application/pdf", scanStatus: "clean",
      extractedText: "Synthetic planned support for seven detail fields. Risks are not documented.",
    });
    const path = `/client-profiles/${profileId}/document-draft`;
    const enabled = await request(server, "PUT", path, "admin", {
      enabled: true, acknowledgeConfidentialAI: true, version: 0,
    }, manager);
    assert.equal(enabled.status, 200, JSON.stringify(enabled.body));
    const ready = await request(server, "GET", path, "admin", undefined, manager);
    const proposal = ready.body as {
      status: string; version: number; profileVersion: number;
      suggestions: { section: string }[]; flags: { text: string }[];
    };
    assert.equal(proposal.status, "ready");
    const linkedSchema = (ai.mock.calls[0].arguments[0] as unknown as { response_format: {
      json_schema: { schema: { properties: { suggestions: { items: {
        properties: { section: { enum: string[] } };
      } } } } };
    } }).response_format.json_schema.schema;
    for (const section of careDetailKeys)
      assert.ok(linkedSchema.properties.suggestions.items.properties.section.enum.includes(section));
    assert.deepEqual(proposal.suggestions.map((s) => s.section), [...careDetailKeys.slice(0, -1)]);
    assert.match(proposal.flags[0].text, /Risks and instructions/);
    const stale = await request(server, "POST", `${path}/approve`, "admin", {
      version: proposal.version, profileVersion: proposal.profileVersion,
      sections: [...careDetailKeys.slice(0, -1)],
    }, manager);
    assert.equal(stale.status, 200, JSON.stringify(stale.body));
    const [persisted] = await db.select().from(clientsTable).where(eq(clientsTable.id, care.id));
    for (const key of careDetailKeys.slice(0, -1)) {
      assert.match(persisted[key], new RegExp(`Synthetic documented ${key}`));
      assert.match(persisted[key], /document:/);
    }
    assert.match(persisted.careNeeds, /^Existing reviewed care instruction/);
    assert.equal(persisted.risksInstructions, "Existing reviewed risk instruction.");
    assert.equal(((await request(server, "GET", `/clients/${care.id}`, "admin", undefined, manager)).body as { careNeeds: string }).careNeeds, persisted.careNeeds);
    assert.equal(((await request(server, "GET", path, "admin", undefined, manager)).body as { status: string }).status, "rejected");
    assert.equal(ai.mock.callCount(), 1);
    // A changed care detail invalidates old suggestions, and the previously
    // missing eighth field can be independently reviewed in a fresh draft.
    await db.update(clientsTable).set({ risksInstructions: "Later manager risk instruction." })
      .where(eq(clientsTable.id, care.id));
    assert.equal((await request(server, "POST", `${path}/approve`, "admin", {
      version: proposal.version, profileVersion: proposal.profileVersion, sections: ["risksInstructions"],
    }, manager)).status, 409);
    const regenerated = (await request(server, "GET", path, "admin", undefined, manager)).body as {
      status: string; version: number; profileVersion: number; suggestions: { section: string }[];
    };
    assert.equal(regenerated.status, "ready");
    assert.deepEqual(regenerated.suggestions.map((item) => item.section), [...careDetailKeys]);
    const final = await request(server, "POST", `${path}/approve`, "admin", {
      version: regenerated.version, profileVersion: regenerated.profileVersion, sections: ["risksInstructions"],
    }, manager);
    assert.equal(final.status, 200, JSON.stringify(final.body));
    const [withRisk] = await db.select().from(clientsTable).where(eq(clientsTable.id, care.id));
    assert.match(withRisk.risksInstructions, /^Later manager risk instruction\./);
    assert.match(withRisk.risksInstructions, /Synthetic documented risk mitigation/);
  } finally {
    ai.mock.restore();
    await db.delete(clientProfilesTable).where(eq(clientProfilesTable.id, profileId));
    if (careId) await db.delete(clientsTable).where(eq(clientsTable.id, careId));
    await db.delete(usersTable).where(eq(usersTable.id, manager));
    await close(server);
  }
});