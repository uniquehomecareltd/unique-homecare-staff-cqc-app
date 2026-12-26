import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { mock } from "node:test";
import { eq } from "drizzle-orm";
import { db, usersTable, clientProfilesTable, clientCrossChecksTable,
  feedbackRecordsTable, visitSpotChecksTable, monthlyAuditsTable,
  familySurveysTable, responsiveCareTable, clientSourceDocumentsTable,
  clientsTable, clientPlansTable, clientProfileSharesTable } from "@workspace/db";
import { openai } from "@workspace/integrations-openai-ai-server";
import { migrateClientCrossChecks } from "../lib/clientCrossCheckMigration";
import { close, listen, request } from "../test/authenticated-request";
import { assertSourceIds, EMPTY, MAX_INPUT_CHARS, compare, compareBatch, validateFindings } from "../lib/clientCrossCheck";

test("citation validation refuses invented questions and IDs", () => {
  const refs = new Set(["profile:v1", "feedback:2", "kloe:9"]);
  assert.throws(() => validateFindings({ findings: [{
    type: "supported", summary: "Invented record", sourceRefs: ["feedback:3"], kloeQuestionId: null,
  }] }, refs, new Set([9])));
  assert.throws(() => validateFindings({ findings: [{
    type: "supported", summary: "Invented question", sourceRefs: ["profile:v1"], kloeQuestionId: 9,
  }] }, refs, new Set([9])));
  assert.equal(MAX_INPUT_CHARS, 120_000);
});

test("empty provider responses identify finish reason and output budget without logging input", async () => {
  const create = mock.method(openai.chat.completions, "create", async () => ({
    choices: [{ finish_reason: "length", message: { content: null } }],
    usage: { completion_tokens: 8192 },
  }) as Awaited<ReturnType<typeof openai.chat.completions.create>>);
  try {
    await assert.rejects(compare("SYNTHETIC_INPUT_MARKER", new Set(["profile:v1"]), new Set()),
      (error: unknown) => {
        assert.ok(error instanceof Error);
        assert.match(error.message, /finish reason: length, completion tokens: 8192/);
        assert.doesNotMatch(error.message, /SYNTHETIC_INPUT_MARKER/);
        return true;
      });
  } finally { create.mock.restore(); }
});

test("fragmented pass retries invented refs once with an exact per-pass allowlist", async () => {
  const source = {
    text: JSON.stringify({ kloeQuestions: [] }), fingerprint: "synthetic",
    batches: [
      { text: JSON.stringify({ records: [{ ref: "spot:2" }] }), refs: new Set(["spot:2"]) },
      { text: JSON.stringify({ records: [{ ref: "audit:3" }] }), refs: new Set(["audit:3"]) },
    ],
    refs: new Set(["spot:2", "audit:3"]), questionIds: new Set<number>(),
  } as unknown as NonNullable<Parameters<typeof compareBatch>[0]>;
  let calls = 0;
  const ai = mock.method(openai.chat.completions, "create", (async (input: { messages: { content: string }[] }) => {
    calls++;
    assert.match(input.messages[0].content, /Allowed sourceRefs.*spot:2/);
    assert.doesNotMatch(input.messages[0].content, /audit:3/, "other passes cannot be cited");
    assert.equal(input.messages[1].content, source.batches[0].text, "retry uses original evidence");
    return { choices: [{ message: { content: JSON.stringify({ findings: [{
      type: "supported", summary: "Synthetic observation",
      sourceRefs: [calls === 1 ? "audit:3" : "spot:2"], kloeQuestionId: null,
    }] }) } }] };
  }) as unknown as typeof openai.chat.completions.create);
  try {
    const result = await compareBatch(source);
    assert.equal(calls, 2);
    assert.deepEqual(result.progress?.findings[0].sourceRefs, ["spot:2"]);
  } finally { ai.mock.restore(); }
});

test("joint synthesis retries an invalid KLOE citation, never publishing the first answer", async () => {
  const source = {
    text: JSON.stringify({ kloeQuestions: [{ ref: "kloe:9", question: "Synthetic criterion" }] }),
    fingerprint: "synthetic", batches: [
      { text: "part 1", refs: new Set(["spot:2"]) },
      { text: "part 2", refs: new Set(["audit:3"]) },
    ],
    refs: new Set(["spot:2", "audit:3", "kloe:9"]), questionIds: new Set([9]),
  } as unknown as NonNullable<Parameters<typeof compareBatch>[0]>;
  const progress = { fingerprint: "synthetic", nextBatch: 2, findings: [{
    type: "supported" as const, summary: "Synthetic spot note", sourceRefs: ["spot:2"], kloeQuestionId: null,
  }] };
  let calls = 0;
  const ai = mock.method(openai.chat.completions, "create", (async (input: { messages: { content: string }[] }) => {
    calls++;
    assert.match(input.messages[0].content, /Allowed sourceRefs.*kloe:9/);
    assert.match(input.messages[0].content, /Allowed kloeQuestionId values: \[9\]/);
    assert.ok(JSON.parse(input.messages[1].content).intermediateObservations);
    return { choices: [{ message: { content: JSON.stringify({ findings: [{
      type: "supported", summary: "Synthetic joint observation",
      sourceRefs: calls === 1 ? ["spot:2"] : ["spot:2", "kloe:9"],
      kloeQuestionId: 9,
    }] }) } }] };
  }) as unknown as typeof openai.chat.completions.create);
  try {
    const result = await compareBatch(source, progress);
    assert.equal(calls, 2);
    assert.deepEqual(result.findings?.[0].sourceRefs, ["spot:2", "kloe:9"]);
  } finally { ai.mock.restore(); }
});

test("two unverified answers fail closed without returning partial findings", async () => {
  let calls = 0;
  const ai = mock.method(openai.chat.completions, "create", (async () => {
    calls++;
    return { choices: [{ message: { content: JSON.stringify({ findings: [{
      type: "supported", summary: "Synthetic", sourceRefs: ["fabricated:1"], kloeQuestionId: null,
    }] }) } }] };
  }) as unknown as typeof openai.chat.completions.create);
  try {
    await assert.rejects(compare("SYNTHETIC_INPUT_MARKER", new Set(["profile:v1"]), new Set()),
      /AI returned an unverified source citation/);
    assert.equal(calls, 2);
  } finally { ai.mock.restore(); }
});

test("multi-pass review never publishes a failed, changed or revoked partial result", async () => {
  const manager = randomUUID(), profileId = randomUUID(), firstId = randomUUID(), secondId = randomUUID();
  const captures: string[] = [];
  let failAt = 2;
  const ai = mock.method(openai.chat.completions, "create", (async (input: { messages: { content: string }[] }) => {
    const text = input.messages[1].content;
    captures.push(text);
    if (captures.length === failAt) throw new Error("Synthetic middle batch failure");
    const parsed = JSON.parse(text) as { records?: { ref: string }[]; sourceRefs?: string[] };
    const refs = parsed.records?.map((record) => record.ref) ??
      [`document:${firstId}`, `document:${secondId}`];
    return { choices: [{ message: { content: JSON.stringify({ findings: [{
      type: "possible_discrepancy", summary: "Synthetic manager review needed",
      sourceRefs: [...new Set(refs)].slice(0, 8), kloeQuestionId: null,
    }] }) } }] };
  }) as unknown as typeof openai.chat.completions.create);
  const server = await listen();
  const path = `/client-profiles/${profileId}/cross-check`;
  try {
    await db.insert(usersTable).values({ id: manager, role: "admin" });
    await db.insert(clientProfilesTable).values({ id: profileId, name: "Synthetic multi-pass", status: "reviewed" });
    await db.insert(clientSourceDocumentsTable).values([
      { id: firstId, clientId: profileId, objectKey: randomUUID(), fileName: "first.pdf",
        fileSize: 80, contentType: "application/pdf", scanStatus: "clean", extractedText: "FIRST-ORIGINAL-" + "a".repeat(80_000) },
      { id: secondId, clientId: profileId, objectKey: randomUUID(), fileName: "second.pdf",
        fileSize: 80, contentType: "application/pdf", scanStatus: "clean", extractedText: "SECOND-DOCUMENT-" + "b".repeat(70_000) },
    ]);
    const body = { enabled: true, acknowledged: true, feedbackIds: [], spotCheckIds: [], auditIds: [],
      familySurveyIds: [], responsiveCareIds: [], carePlanIds: [], sourceDocumentIds: [] };
    const initial = await request(server, "PUT", path, "admin", { ...body, version: 0 }, manager);
    assert.equal((initial.body as { status: string }).status, "pending", JSON.stringify(initial.body));
    assert.deepEqual((initial.body as { findings: unknown[] }).findings, [], "intermediate output stays private");
    const failed = await request(server, "GET", path, "admin", undefined, manager);
    assert.equal((failed.body as { status: string }).status, "failed");
    assert.match((failed.body as { error: string }).error, /middle batch failure/);
    assert.deepEqual((failed.body as { comparedSources: unknown[] }).comparedSources, []);
    await request(server, "GET", path, "admin", undefined, manager);
    assert.equal(captures.length, 2, "failed run does not retry without manager action");
    failAt = -1;
    const resumed = await request(server, "POST", `${path}/retry`, "admin", undefined, manager);
    assert.equal((resumed.body as { status: string }).status, "pending");
    await db.update(clientSourceDocumentsTable).set({ extractedText: "FIRST-CHANGED-" + "c".repeat(80_000) })
      .where(eq(clientSourceDocumentsTable.id, firstId));
    const changed = await request(server, "GET", path, "admin", undefined, manager);
    assert.equal((changed.body as { status: string }).status, "pending");
    const firstPassRefs = (JSON.parse(captures[0]) as { records: { ref: string; part: number }[] })
      .records.map(({ ref, part }) => `${ref}:${part}`);
    const restartedRefs = (JSON.parse(captures.at(-1)!) as { records: { ref: string; part: number }[] })
      .records.map(({ ref, part }) => `${ref}:${part}`);
    assert.deepEqual(restartedRefs, firstPassRefs, "source edit restarts from the first numbered pass");
    assert.deepEqual((changed.body as { findings: unknown[] }).findings, []);
    for (let pass = 0; pass < 18 && !captures.some((capture) => capture.includes("FIRST-CHANGED-")); pass++)
      await request(server, "GET", path, "admin", undefined, manager);
    assert.ok(captures.some((capture) => capture.includes("FIRST-CHANGED-")),
      "changed source text, not stale partial text, is eventually sent");
    const off = await request(server, "PUT", path, "admin", {
      ...body, version: 1, enabled: false, acknowledged: false,
    }, manager);
    assert.equal((off.body as { status: string }).status, "off");
    const callsBeforeConsent = captures.length;
    await request(server, "GET", path, "admin", undefined, manager);
    assert.equal(captures.length, callsBeforeConsent, "revoked consent blocks remaining passes");
    const newConsent = await request(server, "PUT", path, "admin", { ...body, version: 2 }, manager);
    assert.equal((newConsent.body as { status: string }).status, "pending");
    let final = newConsent;
    for (let pass = 0; pass < 24 && (final.body as { status: string }).status === "pending"; pass++)
      final = await request(server, "GET", path, "admin", undefined, manager);
    assert.equal((final.body as { status: string }).status, "ready", JSON.stringify(final.body));
    const included = (final.body as { comparedSources: { ref: string }[] }).comparedSources.map((item) => item.ref);
    assert.ok(included.includes(`document:${firstId}`) && included.includes(`document:${secondId}`));
    assert.deepEqual((final.body as { findings: { sourceRefs: string[] }[] }).findings[0].sourceRefs,
      [`document:${firstId}`, `document:${secondId}`], "final synthesis can cite both documents together");
    assert.ok(captures.some((capture) => capture.includes("SECOND-DOCUMENT-")));
    assert.ok(!captures.at(-1)?.includes("FIRST-ORIGINAL-"), "final joint synthesis uses only current source excerpts");
    // A previous ready review retains its model name. The existing cursor
    // should still advance after an evidence edit, without any special gate.
    await db.update(clientSourceDocumentsTable).set({ extractedText: "AFTER-READY-" + "d".repeat(80_000) })
      .where(eq(clientSourceDocumentsTable.id, firstId));
    let refreshed = await request(server, "GET", path, "admin", undefined, manager);
    assert.equal((refreshed.body as { status: string }).status, "pending");
    for (let pass = 0; pass < 24 && (refreshed.body as { status: string }).status === "pending"; pass++)
      refreshed = await request(server, "GET", path, "admin", undefined, manager);
    assert.equal((refreshed.body as { status: string }).status, "ready", JSON.stringify(refreshed.body));
    assert.ok(captures.some((capture) => capture.includes("AFTER-READY-")));
  } finally {
    await db.delete(clientProfilesTable).where(eq(clientProfilesTable.id, profileId));
    await db.delete(usersTable).where(eq(usersTable.id, manager));
    await close(server);
    ai.mock.restore();
  }
});

test("legacy consent is paused; foreign or quarantined PDFs never leave server; clean extracted text is cited", async () => {
  await migrateClientCrossChecks();
  const manager = randomUUID(), ownerId = randomUUID(), foreignId = randomUUID();
  const documentId = randomUUID(), foreignDocumentId = randomUUID();
  let surveyId: number | undefined;
  const captures: string[] = [];
  const ai = mock.method(openai.chat.completions, "create", (async (input: { messages: { content: string }[] }) => {
    captures.push(input.messages[1].content);
    const data = JSON.parse(input.messages[1].content) as { records?: { ref: string }[]; sourceRefs?: string[] };
    return { choices: [{ message: { content: JSON.stringify({ findings: [{
      type: "missing_evidence", summary: "Synthetic document follow-up",
      sourceRefs: [data.records?.[0]?.ref ?? `document:${documentId}`], kloeQuestionId: null,
    }] }) } }] };
  }) as unknown as typeof openai.chat.completions.create);
  const server = await listen();
  try {
    await db.insert(usersTable).values({ id: manager, role: "admin" });
    await db.insert(clientProfilesTable).values([
      { id: ownerId, name: "Synthetic doc profile", status: "reviewed" },
      { id: foreignId, name: "Another synthetic doc profile", status: "reviewed" },
    ]);
    await db.insert(clientSourceDocumentsTable).values([
      { id: documentId, clientId: ownerId, objectKey: randomUUID(), fileName: "synthetic.pdf",
        fileSize: 50, contentType: "application/pdf", scanStatus: "pending" },
      { id: foreignDocumentId, clientId: foreignId, objectKey: randomUUID(), fileName: "other.pdf",
        fileSize: 50, contentType: "application/pdf", scanStatus: "clean", extractedText: "Other private text" },
    ]);
    await db.insert(clientCrossChecksTable).values({
      profileId: ownerId, enabled: 1, consentVersion: 1, acknowledgedAt: new Date(),
      acknowledgedBy: manager, version: 1,
      sourceIds: { feedback: [], spotChecks: [], audits: [] } as unknown as typeof clientCrossChecksTable.$inferInsert.sourceIds,
    });
    const path = `/client-profiles/${ownerId}/cross-check`;
    const before = await request(server, "GET", path, "admin", undefined, manager);
    assert.equal((before.body as { status: string }).status, "needs_consent");
    assert.equal(captures.length, 0, "old consent never authorises expanded data");
    const body = { enabled: true, acknowledged: true, version: 1,
      feedbackIds: [], spotCheckIds: [], auditIds: [], familySurveyIds: [],
      responsiveCareIds: [], carePlanIds: [], sourceDocumentIds: [foreignDocumentId] };
    assert.equal((await request(server, "PUT", path, "admin",
      { ...body, acknowledged: false, sourceDocumentIds: [] }, manager)).status, 400,
    "old consent cannot be reused to enable expanded data");
    assert.equal(await assertSourceIds({ ...EMPTY, sourceDocuments: [documentId] }, ownerId), true);
    assert.equal((await request(server, "PUT", path, "admin", body, manager)).status, 400,
      "manager cannot select a PDF owned by another profile");
    const selected = await request(server, "PUT", path, "admin",
      { ...body, sourceDocumentIds: [documentId] }, manager);
    assert.equal(selected.status, 200, JSON.stringify(selected.body));
    assert.equal((selected.body as { status: string }).status, "pending");
    assert.equal((selected.body as { error: string | null }).error, null, "saving selections does not start a known-ineligible comparison");
    assert.match((selected.body as { comparisonBlocker: string }).comparisonBlocker, /quarantined/);
    assert.deepEqual((selected.body as { comparedSources: unknown[] }).comparedSources, [],
      "a quarantined PDF must not appear as compared evidence");
    const candidates = await request(server, "GET", `${path}/candidates`, "admin", undefined, manager);
    assert.deepEqual((candidates.body as { sourceDocuments: { id: string; scanStatus: string }[] })
      .sourceDocuments.find((doc) => doc.id === documentId)?.scanStatus, "pending");
    const source = (candidates.body as { sourceDocuments: {
      id: string; scanInProgress: boolean; scanRetryAvailable: boolean; extractionError: string | null;
    }[] }).sourceDocuments.find(doc => doc.id === documentId)!;
    assert.equal(source.scanInProgress, false);
    assert.equal(source.scanRetryAvailable, true, "unclaimed pending scans allow explicit manager retry");
    assert.equal(source.extractionError, null);
    await db.update(clientSourceDocumentsTable).set({ scanStartedAt: new Date(), scanToken: randomUUID() })
      .where(eq(clientSourceDocumentsTable.id, documentId));
    const activeCandidates = await request(server, "GET", `${path}/candidates`, "admin", undefined, manager);
    const active = (activeCandidates.body as { sourceDocuments: { scanInProgress: boolean; scanRetryAvailable: boolean }[] })
      .sourceDocuments[0];
    assert.equal(active.scanInProgress, true);
    assert.equal(active.scanRetryAvailable, false, "an active scan must not invite a duplicate worker");
    const blockedRetry = await request(server, "POST", `${path}/retry`, "admin", undefined, manager);
    assert.equal(blockedRetry.status, 409);
    assert.match((blockedRetry.body as { error: string }).error, /quarantined/);
    assert.equal(captures.length, 0);
    await db.update(clientSourceDocumentsTable).set({
      scanStatus: "clean", extractionError: "No extractable text found. Scan-only PDFs need OCR first.",
      scannedAt: new Date(),
    }).where(eq(clientSourceDocumentsTable.id, documentId));
    const unreadable = await request(server, "GET", path, "admin", undefined, manager);
    assert.equal((unreadable.body as { status: string }).status, "failed");
    assert.match((unreadable.body as { error: string }).error, /No extractable text/);
    assert.match((unreadable.body as { comparisonBlocker: string }).comparisonBlocker, /No extractable text/,
      "current blocker is returned independently of historical error");
    assert.equal(captures.length, 0, "unreadable scans never sent");
    await db.update(clientSourceDocumentsTable).set({
      extractionError: null, extractedText: "x".repeat(MAX_INPUT_CHARS + 1),
    }).where(eq(clientSourceDocumentsTable.id, documentId));
     let oversized = await request(server, "GET", path, "admin", undefined, manager);
     for (let pass = 0; pass < 20 && (oversized.body as { status: string }).status === "pending"; pass++)
       oversized = await request(server, "GET", path, "admin", undefined, manager);
     assert.equal((oversized.body as { status: string }).status, "ready", JSON.stringify(oversized.body));
     const parts = captures.flatMap((capture) =>
       (JSON.parse(capture) as { records?: { ref: string; recordText: string; part: number; parts: number }[] })
         .records?.filter((item) => item.ref === `document:${documentId}`) ?? []);
     assert.ok(parts.length > 1, "large document is sent in more than one complete pass");
     assert.deepEqual(parts.map((part) => part.part), parts.map((_, index) => index + 1));
     assert.equal(parts.map((part) => part.recordText).join(""),
       JSON.stringify({ ref: `document:${documentId}`, content: "x".repeat(MAX_INPUT_CHARS + 1),
         uploadedAt: (await db.select().from(clientSourceDocumentsTable)
           .where(eq(clientSourceDocumentsTable.id, documentId)))[0].uploadedAt.toISOString() }),
       "every character of the source document reaches the model exactly once");
     assert.ok((oversized.body as { comparedSources: { ref: string }[] }).comparedSources
       .some((item) => item.ref === `document:${documentId}`));
     const largeCalls = captures.length;
    await db.update(clientSourceDocumentsTable).set({ extractedText: "SYNTHETIC complete document content" })
      .where(eq(clientSourceDocumentsTable.id, documentId));
    const ready = await request(server, "GET", path, "admin", undefined, manager);
    assert.equal((ready.body as { status: string }).status, "ready");
    assert.match((ready.body as { comparedSources: { ref: string; sha256: string }[] })
      .comparedSources.find((source) => source.ref === `document:${documentId}`)?.sha256 ?? "", /^[0-9a-f]{64}$/,
    "compared sources must include the clean document even when a finding cites it independently");
    assert.ok((ready.body as { comparedSources: { ref: string }[] }).comparedSources
      .some((source) => source.ref.startsWith("profile:v")));
    assert.ok(!(ready.body as { comparedSources: { ref: string }[] }).comparedSources
      .some((source) => source.ref.startsWith("kloe:")), "criteria are not evidence sources");
     assert.equal(captures.length, largeCalls + 1);
     assert.ok(captures.at(-1)?.includes("SYNTHETIC complete document content"));
     assert.ok(!captures.at(-1)?.includes("Other private text"));
    assert.equal((ready.body as { findings: { sourceRefs: string[] }[] }).findings[0].sourceRefs[0], `document:${documentId}`);
    assert.match((ready.body as { findings: { sourceHashes: Record<string, string> }[] })
      .findings[0].sourceHashes[`document:${documentId}`], /^[0-9a-f]{64}$/);
    const autoIncluded = await request(server, "PUT", path, "admin",
      { ...body, version: 2, sourceDocumentIds: [] }, manager);
    assert.equal(autoIncluded.status, 200);
     assert.equal(captures.length, largeCalls + 2, "owned profile PDFs are included automatically even without manual selection");
     assert.ok(captures.at(-1)?.includes("SYNTHETIC complete document content"));
    const [survey] = await db.insert(familySurveysTable).values({
      serviceUserName: "Private service user", respondentName: "Private relative",
      token: `synthetic-${randomUUID()}`, status: "pending",
    }).returning();
    surveyId = survey.id;
    const pendingCandidates = await request(server, "GET", `${path}/candidates`, "admin", undefined, manager);
    assert.ok(!(pendingCandidates.body as { familySurveys: { id: number }[] }).familySurveys.some((r) => r.id === survey.id));
    const pendingLookup = await request(server, "GET", `${path}/candidates?lookupGroup=familySurveys&lookupId=${survey.id}`, "admin", undefined, manager);
    assert.ok(!(pendingLookup.body as { familySurveys: { id: number }[] }).familySurveys.some((r) => r.id === survey.id));
    const notYetSubmitted = await request(server, "PUT", path, "admin",
      { ...body, version: 3, sourceDocumentIds: [], familySurveyIds: [survey.id] }, manager);
    assert.equal(notYetSubmitted.status, 400, "a pending response cannot be linked even by exact ID");
     assert.equal(captures.length, largeCalls + 2, "pending family responses are not sent");
    const submitted = await request(server, "POST", `/family-surveys/respond/${survey.token}`, "staff",
      { additionalComments: "SYNTHETIC submitted family feedback", respondentName: "Private relative" }, manager);
    assert.equal(submitted.status, 200, JSON.stringify(submitted.body));
    const submittedCandidates = await request(server, "GET", `${path}/candidates?lookupGroup=familySurveys&lookupId=${survey.id}`, "admin", undefined, manager);
    assert.match((submittedCandidates.body as { familySurveys: { id: number; label: string }[] })
      .familySurveys.find((r) => r.id === survey.id)?.label ?? "", /Private service user.*Private relative/);
    const linkSubmitted = await request(server, "PUT", path, "admin",
      { ...body, version: 3, sourceDocumentIds: [], familySurveyIds: [survey.id] }, manager);
    assert.equal(linkSubmitted.status, 200);
     assert.equal(captures.length, largeCalls + 3, "submitted response compared only after explicit manager linking");
     assert.ok(captures.at(-1)?.includes("SYNTHETIC submitted family feedback"));
     assert.ok(!captures.at(-1)?.includes("Private relative"));
  } finally {
    if (surveyId) await db.delete(familySurveysTable).where(eq(familySurveysTable.id, surveyId));
    await db.delete(clientProfilesTable).where(eq(clientProfilesTable.id, ownerId));
    await db.delete(clientProfilesTable).where(eq(clientProfilesTable.id, foreignId));
    await db.delete(usersTable).where(eq(usersTable.id, manager));
    await close(server);
    ai.mock.restore();
  }
});

test("explicit manager consent, source changes and revocation gate automatic AI; only allowlisted fields leave server", async () => {
  await migrateClientCrossChecks();
  const manager = randomUUID(), staff = randomUUID();
  const secrets = { name: "Private full name", note: "Manager confidential annotation", contact: "Private home phone" };
  const capture: string[] = [];
  let fail = false;
  let mutateWhileCalling: (() => Promise<void>) | null = null;
  const ai = mock.method(openai.chat.completions, "create", (async (input: { messages: { content: string }[] }) => {
    const text = input.messages[1].content;
    capture.push(text);
    if (fail) throw new Error("Test provider unavailable");
    if (mutateWhileCalling) {
      const action = mutateWhileCalling;
      mutateWhileCalling = null;
      await action();
    }
     const payload = JSON.parse(text) as { profile?: { ref: string }; records?: { ref: string }[];
       sourceRefs?: string[] };
     const versionRef = payload.profile?.ref ?? payload.records?.[0]?.ref ?? payload.sourceRefs?.[0] ?? "";
    return { choices: [{ message: { content: JSON.stringify({ findings: [{
      type: "missing_evidence", summary: "Needs manager review", sourceRefs: [versionRef], kloeQuestionId: null,
    }] }) } }] };
  }) as unknown as typeof openai.chat.completions.create);
  const server = await listen();
  let profileId: string | undefined, otherProfileId: string | undefined;
  let feedbackId: number | undefined, spotId: number | undefined, auditId: number | undefined;
  let surveyId: number | undefined, responsiveId: number | undefined;
  let careClientId: number | undefined;
  try {
    await db.insert(usersTable).values([{ id: manager, role: "admin" }, { id: staff, role: "staff", isVisitMentor: true }]);
    const [profile] = await db.insert(clientProfilesTable).values({
      name: secrets.name, reviewNotes: secrets.note, status: "reviewed",
      sections: { atAGlance: "Test support", aboutMe: "", carePlan: "Test plan",
        dailyRoutines: "", healthMedication: "", risksSafeguarding: "",
        contacts: secrets.contact, documentsReviews: "" },
    }).returning();
    profileId = profile.id;
    const [careClient] = await db.insert(clientsTable).values({
      reference: `SYNTH-${randomUUID()}`, name: "Private linked care client",
      careNeeds: "SYNTHETIC care client needs", preferences: "SYNTHETIC care client preference",
    }).returning(); careClientId = careClient.id;
    await db.insert(clientProfileSharesTable).values({ profileId: profile.id, careClientId: careClient.id });
    const [historicalPlan] = await db.insert(clientPlansTable).values({
      clientId: careClient.id, fileName: "synthetic · CURRENT · fake.pdf", fileSize: 50,
      contentType: "application/pdf", objectKey: randomUUID(),
      extractedText: "SYNTHETIC historical care plan", scanStatus: "clean",
      uploadedAt: new Date("2025-01-01"),
    }).returning();
    await db.insert(clientPlansTable).values({
      clientId: careClient.id, fileName: "synthetic-current.pdf", fileSize: 50,
      contentType: "application/pdf", objectKey: randomUUID(),
      extractedText: "SYNTHETIC current care plan", scanStatus: "clean",
      uploadedAt: new Date("2026-01-01"),
    });
    const [feedback] = await db.insert(feedbackRecordsTable).values({
      feedbackDate: "2026-03-05", type: "compliment", title: "Synthetic report",
      details: "Synthetic feedback first",
    }).returning(); feedbackId = feedback.id;
    const [spot] = await db.insert(visitSpotChecksTable).values({
      mentorId: staff, mentorName: "Test mentor", status: "draft",
      observations: [{ key: "consent_dignity", status: "concern", notes: "Synthetic observation" }],
    }).returning(); spotId = spot.id;
    const [audit] = await db.insert(monthlyAuditsTable).values({
      clientName: "Synthetic audit", month: "2026-03", status: "completed",
      notes: "Synthetic audit text",
    }).returning(); auditId = audit.id;
    const [survey] = await db.insert(familySurveysTable).values({
      serviceUserName: "Private family service user", respondentName: "Private respondent",
      token: "SYNTHETIC_PRIVATE_TOKEN", status: "submitted",
      additionalComments: "Synthetic family comment", submittedAt: new Date(),
    }).returning(); surveyId = survey.id;
    const [responsive] = await db.insert(responsiveCareTable).values({
      clientName: "Private client name", requestIdentified: "Synthetic support request",
      raisedBy: "Family", triggerType: "Family feedback", actionTaken: "Synthetic support action",
      differenceMade: "Synthetic impact",
    }).returning(); responsiveId = responsive.id;
    const responsiveLookup = await request(server, "GET",
      `/client-profiles/${profile.id}/cross-check/candidates?lookupGroup=responsiveCare&lookupId=${responsive.id}`,
      "admin", undefined, manager);
    const responsiveLabel = (responsiveLookup.body as { responsiveCare: { id: number; label: string }[] })
      .responsiveCare.find((r) => r.id === responsive.id)?.label ?? "";
    assert.match(responsiveLabel, /Private client name.*Family feedback.*Synthetic support request/);
    const extraIds = { familySurveyIds: [survey.id], responsiveCareIds: [responsive.id],
      carePlanIds: [historicalPlan.id], sourceDocumentIds: [] };
    const path = `/client-profiles/${profile.id}/cross-check`;
    const get = (user: string, role: "admin" | "staff" = "admin") => request(server, "GET", path, role, undefined, user);
    const put = (enabled: boolean, version: number, ids = { feedbackIds: [feedback.id], spotCheckIds: [spot.id], auditIds: [audit.id] }) =>
      request(server, "PUT", path, "admin", { enabled, acknowledged: enabled,
        version, ...extraIds, ...ids }, manager);
    assert.equal((await get(staff, "staff")).status, 403);
    assert.equal((await request(server, "PUT", path, "staff", { enabled: true }, staff)).status, 403);
    assert.equal((await get(manager)).status, 200);
    const planOptions = await request(server, "GET", `${path}/candidates`, "admin", undefined, manager);
    assert.notEqual((planOptions.body as { currentCarePlanId: number | null }).currentCarePlanId, historicalPlan.id,
      "a historical filename must not mark it current even if it contains CURRENT");
    assert.equal(capture.length, 0, "pre-existing profiles must stay opted out");
    assert.equal((await put(true, 0, { feedbackIds: [feedback.id], spotCheckIds: [spot.id],
      auditIds: [999999999] })).status, 400, "unverified IDs cannot be linked");
    const first = await put(true, 0);
    assert.equal(first.status, 200, JSON.stringify(first.body));
    assert.equal(capture.length, 1);
    assert.equal((first.body as { status: string }).status, "ready");
    const comparedSources = (first.body as { comparedSources: { ref: string }[] }).comparedSources.map((source) => source.ref);
    assert.ok(comparedSources.includes(`feedback:${feedback.id}`) && comparedSources.includes(`spot:${spot.id}`) &&
      comparedSources.includes(`audit:${audit.id}`) && comparedSources.includes(`family:${survey.id}`) &&
      comparedSources.includes(`responsive:${responsive.id}`) && comparedSources.includes(`care-client:${careClient.id}`) &&
      comparedSources.includes(`care-plan:${historicalPlan.id}`),
    "all selected and linked sources must appear, even if none were cited by the AI");
    assert.match((first.body as { findings: { sourceHashes: Record<string, string> }[] })
      .findings[0].sourceHashes["profile:v1"], /^[0-9a-f]{64}$/);
    assert.ok((first.body as { acknowledgedAt: string | null }).acknowledgedAt);
    assert.equal((first.body as { acknowledgedBy: string }).acknowledgedBy, manager);
    const [other] = await db.insert(clientProfilesTable).values({ name: "Other synthetic profile", status: "reviewed" }).returning();
    otherProfileId = other.id;
    const duplicate = await request(server, "PUT", `/client-profiles/${other.id}/cross-check`, "admin", {
      enabled: true, acknowledged: true, version: 0,
      feedbackIds: [feedback.id], spotCheckIds: [], auditIds: [], ...extraIds, carePlanIds: [],
    }, manager);
    assert.equal(duplicate.status, 409, "one selected record cannot be matched to two profiles");
    assert.equal(capture.length, 1);
    assert.equal((await get(manager)).status, 200);
    assert.equal(capture.length, 1, "same fingerprint is not billed twice");
    for (const text of capture) {
      assert.ok(!text.includes(secrets.name), "name excluded");
      assert.ok(!text.includes(secrets.note), "manager note excluded");
      assert.ok(text.includes(secrets.contact), "the newly acknowledged contact section is included");
      assert.ok(!text.includes("Private family service user") &&
        !text.includes("Private respondent") && !text.includes("SYNTHETIC_PRIVATE_TOKEN"));
      assert.ok(!text.includes("Private linked care client"), "care client name is not needed for comparison");
    }
    assert.ok(capture[0].includes("Synthetic feedback first"));
    assert.ok(capture[0].includes("Synthetic observation"));
    assert.ok(capture[0].includes("Synthetic audit text"));
    assert.ok(capture[0].includes("Synthetic family comment"));
    assert.ok(capture[0].includes("Synthetic support request"));
    assert.ok(capture[0].includes("SYNTHETIC care client needs"));
    assert.ok(capture[0].includes("SYNTHETIC current care plan"));
    assert.ok(capture[0].includes("SYNTHETIC historical care plan"));
    const compared = JSON.parse(capture[0]) as { carePlans: { historical: boolean }[] };
    assert.deepEqual(compared.carePlans.map((item) => item.historical), [true, false]);
    assert.equal((await request(server, "PATCH", `/feedback/${feedback.id}`, "admin",
      { details: "Synthetic feedback changed" }, manager)).status, 200);
    assert.equal(capture.length, 2, "real feedback write route awaited automatic AI");
    assert.equal((await get(manager)).status, 200);
    assert.equal(capture.length, 2, "feedback edit automatically compared on manager refresh");
    assert.equal((await request(server, "PATCH", `/visit-spot-checks/${spot.id}`, "staff",
      { feedback: "Synthetic spot-check changed" }, staff)).status, 200);
    assert.equal(capture.length, 3, "real mentor write awaited consented manager AI");
    await get(manager);
    assert.equal(capture.length, 3);
    assert.equal((await request(server, "PATCH", `/monthly-audits/${audit.id}`, "admin",
      { notes: "Synthetic audit changed" }, manager)).status, 200);
    assert.equal(capture.length, 4, "real audit write route awaited automatic AI");
    await get(manager);
    assert.equal(capture.length, 4);
    assert.equal((await request(server, "PATCH", `/client-profiles/${profile.id}`, "admin",
      { version: 1, status: "draft" }, manager)).status, 200);
    assert.equal(((await get(manager)).body as { status: string }).status, "not_reviewed");
    assert.equal(capture.length, 4, "draft profiles never leave server");
    assert.equal((await request(server, "PATCH", `/client-profiles/${profile.id}`, "admin",
      { version: 2, status: "reviewed", sections: { atAGlance: "Changed synthetic support" } }, manager)).status, 200);
    assert.equal(capture.length, 4, "reviewed profile save returns after durable commit without awaiting AI");
    await get(manager);
    assert.equal(capture.length, 5, "reviewed profile changes automatically compared on manager refresh");
    assert.ok(capture[4].includes("Changed synthetic support"));
    await db.update(monthlyAuditsTable).set({ notes: "Synthetic race content" })
      .where(eq(monthlyAuditsTable.id, audit.id));
    mutateWhileCalling = () => db.update(monthlyAuditsTable).set({ notes: "Synthetic changed DURING provider call" })
      .where(eq(monthlyAuditsTable.id, audit.id)).then(() => undefined);
    const race = await get(manager);
    assert.equal(race.status, 200);
    assert.equal((race.body as { status: string }).status, "pending", "stale response cannot be published");
    assert.deepEqual((race.body as { comparedSources: unknown[] }).comparedSources, [],
      "a stale run must not present a current evidence manifest");
    assert.equal(capture.length, 6);
    await get(manager);
    assert.equal(capture.length, 7, "pending comparison recovers");
    await db.update(feedbackRecordsTable).set({ details: "Synthetic consent race" })
      .where(eq(feedbackRecordsTable.id, feedback.id));
    mutateWhileCalling = () => db.update(clientCrossChecksTable)
      .set({ enabled: 0, version: 2, status: "off", findings: [], leaseToken: null, leaseUntil: null })
      .where(eq(clientCrossChecksTable.profileId, profile.id)).then(() => undefined);
    const revokedDuringCall = await get(manager);
    assert.equal((revokedDuringCall.body as { status: string }).status, "off",
      "opt-out while provider runs cannot publish results");
    assert.equal(capture.length, 8);
    const reenabled = await put(true, 2);
    assert.equal(reenabled.status, 200);
    assert.equal(capture.length, 9);
    await db.update(feedbackRecordsTable).set({ details: "x".repeat(MAX_INPUT_CHARS + 1) })
      .where(eq(feedbackRecordsTable.id, feedback.id));
     let tooLarge = await get(manager);
     for (let pass = 0; pass < 20 && (tooLarge.body as { status: string }).status === "pending"; pass++)
       tooLarge = await get(manager);
     assert.equal((tooLarge.body as { status: string }).status, "ready", JSON.stringify(tooLarge.body));
     assert.ok(capture.length > 9, "large text requires multiple complete model calls");
     const oversizedCalls = capture.length;
    fail = true;
    assert.equal((await request(server, "PATCH", `/feedback/${feedback.id}`, "admin",
      { details: "Synthetic new failure" }, manager)).status, 200,
    "provider failure must not undo the successful source save");
    assert.equal((await db.select({ details: feedbackRecordsTable.details }).from(feedbackRecordsTable)
      .where(eq(feedbackRecordsTable.id, feedback.id)))[0]?.details, "Synthetic new failure");
    const failed = await get(manager);
    assert.equal((failed.body as { status: string }).status, "failed");
    assert.deepEqual((failed.body as { comparedSources: unknown[] }).comparedSources, []);
     assert.equal(capture.length, oversizedCalls + 1);
    await get(manager);
     assert.equal(capture.length, oversizedCalls + 1, "unchanged failure does not repeatedly charge");
    fail = false;
    assert.equal((await request(server, "POST", `${path}/retry`, "admin", undefined, manager)).status, 200);
     assert.equal(capture.length, oversizedCalls + 2);
    assert.equal((await request(server, "POST", `${path}/retry`, "staff", undefined, staff)).status, 403,
      "only a manager can rerun the client's comparison");
    const repeated = await request(server, "POST", `${path}/retry`, "admin", undefined, manager);
    assert.equal((repeated.body as { status: string }).status, "ready");
    assert.equal(capture.length, oversizedCalls + 3, "explicit rerun compares saved selections even when current");
    assert.ok((repeated.body as { comparedSources: { ref: string }[] }).comparedSources
      .some((source) => source.ref === `spot:${spot.id}`));
    assert.ok((repeated.body as { comparedSources: { ref: string }[] }).comparedSources
      .some((source) => source.ref === `audit:${audit.id}`));
    await get(manager);
    assert.equal(capture.length, oversizedCalls + 3, "polling a ready result does not rerun it");
    assert.equal((await request(server, "DELETE", `/feedback/${feedback.id}`, "admin", undefined, manager)).status, 204);
    const removed = await get(manager);
    assert.equal((removed.body as { status: string }).status, "failed");
    assert.match((removed.body as { error: string }).error, /deleted/);
      assert.equal(capture.length, oversizedCalls + 3, "deleted source was not included in another AI request");
    const off = await put(false, 3, { feedbackIds: [], spotCheckIds: [], auditIds: [] });
    assert.equal(off.status, 200);
    assert.equal((off.body as { findings: unknown[] }).findings.length, 0, "opt out purges findings");
    assert.deepEqual((off.body as { comparedSources: unknown[] }).comparedSources, [],
      "opt out must not expose previously compared sources");
    await get(manager);
      assert.equal(capture.length, oversizedCalls + 3, "opt out revokes further AI");
    assert.ok(!(await db.select().from(clientCrossChecksTable).where(eq(clientCrossChecksTable.profileId, profile.id)))[0]?.enabled);
  } finally {
    if (otherProfileId) await db.delete(clientProfilesTable).where(eq(clientProfilesTable.id, otherProfileId));
    if (profileId) await db.delete(clientProfilesTable).where(eq(clientProfilesTable.id, profileId));
    if (careClientId) await db.delete(clientsTable).where(eq(clientsTable.id, careClientId));
    if (feedbackId) await db.delete(feedbackRecordsTable).where(eq(feedbackRecordsTable.id, feedbackId));
    if (spotId) await db.delete(visitSpotChecksTable).where(eq(visitSpotChecksTable.id, spotId));
    if (auditId) await db.delete(monthlyAuditsTable).where(eq(monthlyAuditsTable.id, auditId));
    if (surveyId) await db.delete(familySurveysTable).where(eq(familySurveysTable.id, surveyId));
    if (responsiveId) await db.delete(responsiveCareTable).where(eq(responsiveCareTable.id, responsiveId));
    await db.delete(usersTable).where(eq(usersTable.id, staff));
    await db.delete(usersTable).where(eq(usersTable.id, manager));
    await close(server);
    ai.mock.restore();
  }
});