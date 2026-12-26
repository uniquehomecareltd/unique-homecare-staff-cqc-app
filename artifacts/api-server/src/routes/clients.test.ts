import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import test, { mock } from "node:test";
import { eq } from "drizzle-orm";
import { db, clientsTable, clientAssignmentsTable, clientPlansTable, clientProfilesTable, clientProfileSharesTable, clientSourceDocumentsTable, clientCrossChecksTable, usersTable } from "@workspace/db";
import { openai } from "@workspace/integrations-openai-ai-server";
import { checkCarePlanFile, parseCarePlan, planDraftPasses } from "../lib/carePlanFiles";
import { objectStorageClient } from "../lib/objectStorage";
import { sourceMalwareScanner } from "../lib/sourceMalwareScanner";
import { close, listen, request } from "../test/authenticated-request";
import { migrateCarePlanPreviews } from "../lib/carePlanPreviewMigration";

test.before(async () => { await migrateCarePlanPreviews(); });

test("manager care-detail proposals use only explicit links and conditional saves preserve externally updated details", async () => {
  const manager = randomUUID(), staff = randomUUID(), profileId = randomUUID();
  const server = await listen();
  let careId: number | undefined;
  try {
    await db.insert(usersTable).values([{ id: manager, role: "admin" }, { id: staff, role: "staff" }]);
    const [care] = await db.insert(clientsTable).values({ reference: `SYN-${randomUUID()}`, name: "Synthetic detail client" }).returning();
    careId = care.id;
    const path = `/clients/${care.id}`;
    assert.deepEqual((await request(server, "GET", `${path}/linked-profile`, "admin", undefined, manager)).body, { profile: null });
    await db.insert(clientProfilesTable).values({ id: profileId, name: care.name, status: "draft" });
    assert.deepEqual((await request(server, "GET", `${path}/linked-profile`, "admin", undefined, manager)).body, { profile: null },
      "a matching name must never infer ownership");
    await db.insert(clientProfileSharesTable).values({ profileId, careClientId: care.id });
    const linked = await request(server, "GET", `${path}/linked-profile`, "admin", undefined, manager);
    assert.equal(linked.status, 200);
    assert.deepEqual(linked.body, { profile: { id: profileId, name: care.name, version: 1, status: "draft" } },
      "managers can review proposals before the linked profile is shared with staff");
    assert.equal((await request(server, "GET", `${path}/linked-profile`, "staff", undefined, staff)).status, 403);
    assert.equal((await request(server, "GET", `${path}/linked-profile`, "none")).status, 401);
    const initial = (await request(server, "GET", path, "admin", undefined, manager)).body as typeof care & { detailsRevision: string };
    assert.match(initial.detailsRevision, /^[a-f0-9]{64}$/);
    // Simulate the same row update an approved document suggestion performs.
    await db.update(clientsTable).set({ careNeeds: "Synthetic manager-approved sourced addition." }).where(eq(clientsTable.id, care.id));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("No test listener");
    const conditionalSave = (revision: string, careNeeds: string) => fetch(`http://127.0.0.1:${address.port}${path}`, {
      method: "PATCH", headers: { "Content-Type": "application/json", "x-test-role": "admin", "x-test-user-id": manager,
        "If-Match": `"${revision}"` },
      body: JSON.stringify({ reference: care.reference, name: care.name, careNeeds }),
    });
    const rejected = await conditionalSave(initial.detailsRevision, "");
    assert.equal(rejected.status, 409);
    assert.match((await rejected.json() as { error: string }).error, /edits were not saved/);
    const current = (await request(server, "GET", path, "admin", undefined, manager)).body as typeof initial;
    assert.equal(current.careNeeds, "Synthetic manager-approved sourced addition.");
    assert.notEqual(current.detailsRevision, initial.detailsRevision);
    const saved = await conditionalSave(current.detailsRevision, `${current.careNeeds}\nSynthetic manual addition.`);
    assert.equal(saved.status, 200);
    const savedBody = await saved.json() as typeof initial;
    assert.match(savedBody.careNeeds, /manager-approved sourced addition/);
    assert.notEqual(savedBody.detailsRevision, current.detailsRevision);
    assert.equal((await conditionalSave(current.detailsRevision, "Stale repeat")).status, 409,
      "successive saves require the returned current revision");
    assert.equal((await request(server, "GET", path, "admin", undefined, manager)).status, 200);
  } finally {
    await db.delete(clientProfilesTable).where(eq(clientProfilesTable.id, profileId));
    if (careId) await db.delete(clientsTable).where(eq(clientsTable.id, careId));
    await db.delete(usersTable).where(eq(usersTable.id, manager));
    await db.delete(usersTable).where(eq(usersTable.id, staff));
    await close(server);
  }
});

test("manual care-detail saves respond without AI and invalidate in-flight consented comparisons", async () => {
  const manager = randomUUID(), profileId = randomUUID();
  const server = await listen();
  let careId: number | undefined, releaseAI = () => {}, startedAI = () => {}, calls = 0;
  const gate = new Promise<void>(resolve => { releaseAI = resolve; });
  const started = new Promise<void>(resolve => { startedAI = resolve; });
  const ai = mock.method(openai.chat.completions, "create", (async (input: { messages: { content: string }[] }) => {
    calls++; startedAI(); await gate;
    const payload = JSON.parse(input.messages[1].content) as { profile: { ref: string } };
    return { choices: [{ message: { content: JSON.stringify({ findings: [{
      type: "supported", summary: "Synthetic reviewed evidence.", sourceRefs: [payload.profile.ref], kloeQuestionId: null,
    }] }) } }] };
  }) as unknown as typeof openai.chat.completions.create);
  let comparison: ReturnType<typeof request> | undefined;
  async function promptly<T>(operation: Promise<T>) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try { return await Promise.race([operation, new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("Manual care-detail save waited for AI")), 3000);
    })]); } finally { clearTimeout(timer); }
  }
  try {
    await db.insert(usersTable).values({ id: manager, role: "admin" });
    const [care] = await db.insert(clientsTable).values({ reference: `SYN-${randomUUID()}`, name: "Synthetic nonblocking care save" }).returning();
    careId = care.id;
    await db.insert(clientProfilesTable).values({ id: profileId, name: "Synthetic linked profile", status: "reviewed" });
    await db.insert(clientProfileSharesTable).values({ profileId, careClientId: care.id });
    await db.insert(clientCrossChecksTable).values({
      profileId, enabled: 1, consentVersion: 2, acknowledgedAt: new Date(), acknowledgedBy: manager,
      status: "ready", fingerprint: "synthetic-obsolete", profileVersion: 1,
      sourceIds: { feedback: [], spotChecks: [], audits: [], familySurveys: [], responsiveCare: [], carePlans: [], sourceDocuments: [] },
      findings: [],
    });
    const path = `/clients/${care.id}`, crossCheck = `/client-profiles/${profileId}/cross-check`;
    const save = (careNeeds: string) => request(server, "PATCH", path, "admin", {
      reference: care.reference, name: care.name, careNeeds,
    }, manager);
    assert.equal((await promptly(save("Synthetic manual care update."))).status, 200);
    assert.equal(calls, 0, "a manual care-detail save never starts an AI request");
    comparison = request(server, "GET", crossCheck, "admin", undefined, manager);
    await promptly(started);
    assert.equal(calls, 1);
    assert.equal((await promptly(save("Synthetic newer care update during AI."))).status, 200);
    assert.equal(calls, 1, "saving during an outstanding comparison remains prompt");
    releaseAI();
    const obsolete = await comparison;
    assert.equal((obsolete.body as { status: string }).status, "pending");
    assert.deepEqual((obsolete.body as { findings: unknown[] }).findings, [], "old care-detail findings cannot publish");
    const current = await request(server, "GET", crossCheck, "admin", undefined, manager);
    assert.equal((current.body as { status: string }).status, "ready");
    assert.equal(calls, 2);
    await request(server, "GET", crossCheck, "admin", undefined, manager);
    assert.equal(calls, 2, "unchanged care-detail comparison is not billed again");
  } finally {
    releaseAI(); if (comparison) await comparison.catch(() => undefined);
    ai.mock.restore();
    await db.delete(clientProfilesTable).where(eq(clientProfilesTable.id, profileId));
    if (careId) await db.delete(clientsTable).where(eq(clientsTable.id, careId));
    await db.delete(usersTable).where(eq(usersTable.id, manager));
    await close(server);
  }
});

test("care plan validation rejects wrong MIME, signature, oversize, legacy Word and corrupt content", async () => {
  assert.throws(() => checkCarePlanFile("plan.doc", "application/msword", Buffer.from("hello")), /Convert to .docx/);
  assert.throws(() => checkCarePlanFile("plan.pdf", "application/pdf", Buffer.from("hello")), /signature/);
  assert.throws(() => checkCarePlanFile("plan.docx", "application/pdf", Buffer.from("PK\x03\x04")), /MIME/);
  assert.throws(() => checkCarePlanFile("plan.pdf", "application/pdf", Buffer.alloc(10 * 1024 * 1024 + 1)), /10 MB/);
  await assert.rejects(parseCarePlan("plan.pdf", "application/pdf", Buffer.from("%PDF-broken")), /Could not parse|No extractable/);
  const longText = `${"Complete plan instructions. ".repeat(6000)}FINAL INSTRUCTION: ask before assisting`;
  const extracted = await parseCarePlan("long.pdf", "application/pdf", carePlanPdfPages(longText));
  assert.ok(extracted.length > 100_000);
  assert.match(extracted, /FINAL INSTRUCTION: ask before assisting/);
  const parts = planDraftPasses(extracted, "What does the plan instruct?");
  assert.ok(parts.length > 1);
  assert.equal(parts.join(""), extracted, "every character, including the final instruction, reaches a bounded pass");
  assert.ok(parts.every(part => part.length <= 20_000));
});

test("only assigned staff can view or draft, managers own writes, public tokens cannot access plans, AI never writes", async () => {
  const manager = randomUUID(), assigned = randomUUID(), stranger = randomUUID();
  const server = await listen();
  let clientId: number | undefined;
  let oversizedNotes = false, partNumber = 0;
  const ai = mock.method(openai.chat.completions, "create", async (input: unknown) => ({
    choices: [{ finish_reason: "stop", message: { content: !oversizedNotes
      ? "The plan instructs staff to ask before assisting; no care delivery is evidenced."
      : JSON.stringify(input).includes("completeNotes")
        ? "Combined all plan parts for review."
        : `Part ${++partNumber}: ${"Caveat. ".repeat(750)}` } }],
  }) as never);
  try {
    await db.insert(usersTable).values([
      { id: manager, role: "admin" }, { id: assigned, role: "staff" }, { id: stranger, role: "staff" },
    ]);
    const created = await request(server, "POST", "/clients", "admin", { reference: `TEST-${randomUUID()}`, name: "Test private client" }, manager);
    assert.equal(created.status, 201, JSON.stringify(created.body));
    clientId = (created.body as { id: number }).id;
    const path = `/clients/${clientId}`;
    assert.equal((await request(server, "GET", path, "none")).status, 401);
    const denied = await request(server, "GET", path, "staff", undefined, stranger);
    assert.equal(denied.status, 404, JSON.stringify(denied.body));
    assert.equal((await request(server, "GET", "/clients", "staff", undefined, stranger)).body instanceof Array, true);
    assert.equal(((await request(server, "GET", "/clients", "staff", undefined, stranger)).body as unknown[]).length, 0);
    assert.equal((await request(server, "PATCH", path, "staff", { name: "Wrong" }, assigned)).status, 403);
    assert.equal((await request(server, "DELETE", path, "staff", undefined, assigned)).status, 403);
    assert.equal((await request(server, "PUT", `${path}/assignments`, "staff", { staffIds: [stranger] }, assigned)).status, 403);
    assert.equal((await request(server, "PUT", `${path}/assignments`, "admin", { staffIds: [assigned, manager] }, manager)).status, 200);
    assert.deepEqual((await db.select({ staffId: clientAssignmentsTable.staffId }).from(clientAssignmentsTable)
      .where(eq(clientAssignmentsTable.clientId, clientId))).map((row) => row.staffId).sort(), [assigned, manager].sort());
    assert.equal((await request(server, "GET", path, "admin", undefined, manager)).status, 200);
    assert.equal((await request(server, "GET", path, "staff", undefined, stranger)).status, 404);
    assert.equal((await request(server, "PUT", `${path}/assignments`, "admin", { staffIds: [stranger, randomUUID()] }, manager)).status, 400);
    assert.deepEqual((await db.select({ staffId: clientAssignmentsTable.staffId }).from(clientAssignmentsTable)
      .where(eq(clientAssignmentsTable.clientId, clientId))).map((row) => row.staffId).sort(), [assigned, manager].sort(),
      "invalid assignments cannot clear existing care assignments");
    assert.equal((await request(server, "PUT", `${path}/assignments`, "admin", { staffIds: [assigned] }, manager)).status, 200);
    assert.equal((await request(server, "GET", path, "staff", undefined, assigned)).status, 200);
    assert.equal((await request(server, "GET", path, "staff", undefined, stranger)).status, 404);
    const [plan] = await db.insert(clientPlansTable).values({
      clientId, objectKey: randomUUID(), fileName: "test.pdf", fileSize: 12,
      contentType: "application/pdf", malwareStatus: "clean",
      extractedText: `${"Ask before helping the client. ".repeat(500)}Tail instructions: use two carers.`,
    }).returning();
    const draftPath = `${path}/draft`;
    const body = { requestId: randomUUID(), planId: plan.id, question: "What does the plan say?", acknowledged: true };
    const completePreview = async () => {
      let result = await request(server, "POST", draftPath, "staff", { ...body, requestId: randomUUID() }, assigned);
      for (let steps = 0; result.status === 200 && (result.body as { status: string }).status === "pending" && steps < 128; steps++) {
        const state = result.body as { id: string; completedSteps: number };
        result = await request(server, "POST", `${draftPath}/${state.id}/step`, "staff",
          { acknowledged: true, completedSteps: state.completedSteps }, assigned);
      }
      return result;
    };
    assert.equal((await request(server, "POST", draftPath, "none", body)).status, 401);
    assert.equal((await request(server, "POST", draftPath, "staff", body, stranger)).status, 404);
    assert.equal((await request(server, "POST", draftPath, "staff", { ...body, acknowledged: false }, assigned)).status, 400);
    assert.equal((await request(server, "POST", draftPath, "staff", { ...body, planId: plan.id + 9999 }, assigned)).status, 409);
    assert.equal((await request(server, "GET", `${path}/plans/${plan.id}/download`, "staff", undefined, stranger)).status, 404);
    assert.equal((await request(server, "GET", `/storage/objects/care-plans/${plan.objectKey}`, "admin", undefined, manager)).status, 404,
      "generic object route cannot bypass client/version access checks");
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("No test listener");
    const legacy = new FormData();
    legacy.append("file", new Blob(["legacy data"], { type: "application/msword" }), "old.doc");
    const legacyResponse = await fetch(`http://127.0.0.1:${address.port}${path}/plans`, {
      method: "POST", headers: { "x-test-role": "admin", "x-test-user-id": manager }, body: legacy,
    });
    assert.equal(legacyResponse.status, 400);
    assert.match((await legacyResponse.json() as { error: string }).error, /Convert to .docx/);
    const invalidPdf = new FormData();
    invalidPdf.append("file", new Blob(["not a pdf"], { type: "application/pdf" }), "bad.pdf");
    const invalidResponse = await fetch(`http://127.0.0.1:${address.port}${path}/plans`, {
      method: "POST", headers: { "x-test-role": "admin", "x-test-user-id": manager }, body: invalidPdf,
    });
    assert.equal(invalidResponse.status, 400);
    assert.match((await invalidResponse.json() as { error: string }).error, /signature/);
    assert.equal((await db.select().from(clientPlansTable).where(eq(clientPlansTable.clientId, clientId))).length, 1,
      "failed uploads must not create versions");
    const result = await completePreview();
    assert.equal(result.status, 200);
    assert.equal(ai.mock.callCount(), 1);
    const requestToAi = ai.mock.calls[0]?.arguments[0] as { max_completion_tokens: number; messages: { content: string }[] };
    assert.equal(requestToAi.max_completion_tokens, 2048);
    assert.match(requestToAi.messages[1].content, /Tail instructions: use two carers/);
    assert.equal((result.body as { sourceFile: string }).sourceFile, "test.pdf");
    assert.match((await db.select().from(clientPlansTable).where(eq(clientPlansTable.id, plan.id)))[0]?.extractedText ?? "", /Tail instructions: use two carers/);
    const longPlan = `${"Offer planned support. ".repeat(5100)}Final instruction: check consent before care.`;
    await db.update(clientPlansTable).set({ extractedText: longPlan }).where(eq(clientPlansTable.id, plan.id));
    const beforeLong = ai.mock.callCount();
    assert.equal((await completePreview()).status, 200);
    const calls = ai.mock.calls.slice(beforeLong);
    assert.ok(calls.length > 2, "multiple bounded passes plus synthesis");
    assert.ok(calls.slice(0, -1).every(call =>
      JSON.stringify(call.arguments[0]).length < 26_000), "no oversized model call");
    assert.ok(calls.some(call => JSON.stringify(call.arguments[0]).includes("Final instruction: check consent before care.")));
    // Previously >24k of complete part notes immediately returned 413 despite
    // every source part having been processed successfully.
    oversizedNotes = true;
    const beforeOversized = ai.mock.callCount();
    const longDraft = await completePreview();
    assert.equal(longDraft.status, 200, JSON.stringify(longDraft.body));
    assert.equal((longDraft.body as { text: string }).text, "Combined all plan parts for review.");
    const synthesisCalls = ai.mock.calls.slice(beforeOversized).filter(call =>
      JSON.stringify(call.arguments[0]).includes("completeNotes"));
    assert.ok(synthesisCalls.length > 1, "large complete notes require more than one bounded synthesis");
    assert.ok(synthesisCalls.some(call => JSON.stringify(call.arguments[0]).includes(`Part ${partNumber}:`)),
      "the final part must reach a synthesis call");
    oversizedNotes = false;
    assert.equal((await request(server, "PUT", `${path}/assignments`, "admin", { staffIds: [] }, manager)).status, 200);
    assert.equal((await request(server, "POST", draftPath, "staff", body, assigned)).status, 404);
    assert.equal((await request(server, "GET", path, "staff", undefined, assigned)).status, 404);
  } finally {
    ai.mock.restore();
    if (clientId) await db.delete(clientsTable).where(eq(clientsTable.id, clientId));
    await db.delete(usersTable).where(eq(usersTable.id, manager));
    await db.delete(usersTable).where(eq(usersTable.id, assigned));
    await db.delete(usersTable).where(eq(usersTable.id, stranger));
    await close(server);
  }
});

function carePlanPdf(text: string) {
  const chunks = text.match(/.{1,120}/g) ?? [];
  const stream = `BT /F1 18 Tf 72 720 Td ${chunks.map((part) => `(${part}) Tj 0 0 Td`).join(" ")} ET`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>",
    `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = [0];
  for (let i = 0; i < objects.length; i++) {
    offsets.push(Buffer.byteLength(pdf));
    pdf += `${i + 1} 0 obj\n${objects[i]}\nendobj\n`;
  }
  const xref = Buffer.byteLength(pdf);
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  pdf += offsets.slice(1).map((n) => `${String(n).padStart(10, "0")} 00000 n `).join("\n");
  return Buffer.from(`${pdf}\ntrailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
}

function carePlanPdfPages(text: string) {
  const lines = text.match(/.{1,110}/g) ?? [];
  const pages = Array.from({ length: Math.ceil(lines.length / 20) }, (_, index) => lines.slice(index * 20, (index + 1) * 20));
  const fontId = 3 + pages.length * 2;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Kids [${pages.map((_, i) => `${3 + i * 2} 0 R`).join(" ")}] /Count ${pages.length} >>`,
    ...pages.flatMap((page, i) => {
      const stream = `BT /F1 10 Tf 25 740 Td ${page.map(line => `(${line}) Tj 0 -25 Td`).join(" ")} ET`;
      return [
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${fontId} 0 R >> >> /Contents ${4 + i * 2} 0 R >>`,
        `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`,
      ];
    }),
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = [0];
  for (let i = 0; i < objects.length; i++) {
    offsets.push(Buffer.byteLength(pdf));
    pdf += `${i + 1} 0 obj\n${objects[i]}\nendobj\n`;
  }
  const xref = Buffer.byteLength(pdf);
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  pdf += offsets.slice(1).map(n => `${String(n).padStart(10, "0")} 00000 n `).join("\n");
  return Buffer.from(`${pdf}\ntrailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
}

test("assigned plans quarantine infected and unavailable scans, retry safely, and rescan clean downloads", async () => {
  const manager = randomUUID(), assigned = randomUUID(), stranger = randomUUID();
  const objects = new Map<string, Buffer>();
  const bucket = mock.method(objectStorageClient, "bucket", (() => ({
    file: (path: string) => ({
      save: async (bytes: Buffer) => { objects.set(path, Buffer.from(bytes)); },
      delete: async () => { objects.delete(path); },
      createReadStream: () => objects.has(path)
        ? Readable.from([objects.get(path)!])
        : Readable.from((async function* () { throw new Error("missing object"); })()),
    }),
  })) as unknown as typeof objectStorageClient.bucket);
  let outcome: "clean" | "rejected" | "error" = "clean";
  const scanner = mock.method(sourceMalwareScanner, "scanSourceBytes", async () => outcome);
  const batchScanner = mock.method(sourceMalwareScanner, "scanSourceBatch", async (items: { key: string; bytes: Buffer }[]) =>
    new Map(items.map((item) => [item.key, outcome])));
  const server = await listen();
  let clientId: number | undefined;
  try {
    await db.insert(usersTable).values([
      { id: manager, role: "admin" }, { id: assigned, role: "staff" }, { id: stranger, role: "staff" },
    ]);
    const created = await request(server, "POST", "/clients", "admin", { reference: `TEST-${randomUUID()}`, name: "Scanned client" }, manager);
    assert.equal(created.status, 201);
    clientId = (created.body as { id: number }).id;
    const path = `/clients/${clientId}`;
    await request(server, "PUT", `${path}/assignments`, "admin", { staffIds: [assigned] }, manager);
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("No test listener");
    const upload = async (bytes: Buffer) => {
      const form = new FormData();
      form.append("file", new Blob([new Uint8Array(bytes)], { type: "application/pdf" }), "care.pdf");
      const response = await fetch(`http://127.0.0.1:${address.port}${path}/plans`, {
        method: "POST", headers: { "x-test-role": "admin", "x-test-user-id": manager }, body: form,
      });
      return { status: response.status, body: await response.json() as { id: number; malwareStatus: string; malwareMessage: string; malwareScannedAt: string | null } };
    };
    const draft = (id: number) => request(server, "POST", `${path}/draft`, "staff", { requestId: randomUUID(), planId: id, question: "Summary?", acknowledged: true }, assigned);
    const pdf = carePlanPdf("Consent is required before assistance.");

    const waitForScan = async (planId: number) => {
      for (let i = 0; i < 60; i++) {
        const [row] = await db.select().from(clientPlansTable).where(eq(clientPlansTable.id, planId));
        if (row && row.malwareStatus !== "pending") return row;
        await new Promise((r) => setTimeout(r, 25));
      }
      throw new Error(`Timed out waiting for care plan ${planId} background scan`);
    };

    outcome = "rejected";
    const infected = await upload(Buffer.from("%PDF-malware-payload-not-parseable"));
    assert.equal(infected.status, 201);
    assert.equal(infected.body.malwareStatus, "pending", "upload returns immediately while background scan runs");
    const infectedDone = await waitForScan(infected.body.id);
    assert.equal(infectedDone.malwareStatus, "rejected", "infected PDF never reaches parser");
    const infectedListed = ((await request(server, "GET", path, "admin", undefined, manager)).body as {
      plans: { id: number; malwareStatus: string; malwareMessage: string }[];
    }).plans.find((p) => p.id === infected.body.id);
    assert.match(infectedListed?.malwareMessage ?? "", /Malware detected/);
    assert.equal((await request(server, "GET", `${path}/plans/${infected.body.id}/download`, "staff", undefined, assigned)).status, 423);
    assert.equal((await draft(infected.body.id)).status, 423);
    assert.equal((await request(server, "POST", `${path}/plans/${infected.body.id}/scan`, "admin", undefined, manager)).status, 409);
    assert.equal(infectedDone.extractedText, "");

    outcome = "error";
    const outage = await upload(pdf);
    assert.equal(outage.status, 201);
    assert.equal(outage.body.malwareStatus, "pending");
    const outageDone = await waitForScan(outage.body.id);
    assert.equal(outageDone.malwareStatus, "error");
    assert.equal(outageDone.malwareScannedAt, null);
    assert.equal((await request(server, "GET", `${path}/plans/${outage.body.id}/download`, "admin", undefined, manager)).status, 423);
    assert.equal((await request(server, "POST", `${path}/plans/${outage.body.id}/scan`, "staff", undefined, assigned)).status, 403);
    assert.equal((await request(server, "POST", `${path}/plans/${outage.body.id}/scan`, "none")).status, 401);
    assert.equal((await request(server, "POST", `${path}/plans/${outage.body.id}/scan`, "admin", undefined, manager)).status, 200);
    assert.equal((await waitForScan(outage.body.id)).malwareStatus, "error");

    outcome = "clean";
    const retried = await request(server, "POST", `${path}/plans/${outage.body.id}/scan`, "admin", undefined, manager);
    assert.equal(retried.status, 200);
    assert.equal((retried.body as { malwareStatus: string; scanRetryAvailable: boolean }).malwareStatus, "pending");
    assert.equal((retried.body as { scanRetryAvailable: boolean }).scanRetryAvailable, false);
    assert.equal((await waitForScan(outage.body.id)).malwareStatus, "clean");
    const directClean = await upload(pdf);
    assert.equal(directClean.status, 201);
    assert.equal(directClean.body.malwareStatus, "pending");
    assert.equal((await waitForScan(directClean.body.id)).malwareStatus, "clean");
    assert.equal((await draft(outage.body.id)).status, 200);
    const downloadPath = `${path}/plans/${outage.body.id}/download`;
    assert.equal((await request(server, "GET", downloadPath, "staff", undefined, stranger)).status, 404);
    assert.equal((await request(server, "GET", downloadPath, "none")).status, 401);
    assert.equal((await request(server, "GET", downloadPath, "staff", undefined, assigned)).status, 200);
    const listed = await request(server, "GET", path, "staff", undefined, assigned);
    const planMeta = (listed.body as { plans: { malwareStatus: string; malwareMessage: string; malwareScannedAt: string }[] }).plans;
    assert.equal(planMeta[0]?.malwareStatus, "clean");
    assert.ok(planMeta[0]?.malwareScannedAt);
    assert.match(planMeta[0]?.malwareMessage ?? "", /passed/);

    // Scanner error on download must return 503 WITHOUT demoting a previously clean plan or wiping extractedText.
    outcome = "error";
    const downloadErrRes = await request(server, "GET", `${path}/plans/${directClean.body.id}/download`, "staff", undefined, assigned);
    assert.equal(downloadErrRes.status, 503);
    assert.equal((downloadErrRes.body as { malwareStatus?: string }).malwareStatus, "clean");
    const afterDownloadErr = (await db.select().from(clientPlansTable).where(eq(clientPlansTable.id, directClean.body.id)))[0];
    assert.equal(afterDownloadErr?.malwareStatus, "clean");
    assert.ok(afterDownloadErr?.extractedText.includes("Consent"));
    assert.equal((await draft(directClean.body.id)).status, 200);

    // Malware found on download DOES quarantine the plan.
    outcome = "rejected";
    assert.equal((await request(server, "GET", downloadPath, "staff", undefined, assigned)).status, 423);
    assert.equal((await db.select().from(clientPlansTable).where(eq(clientPlansTable.id, outage.body.id)))[0]?.malwareStatus, "rejected");
    assert.equal((await draft(outage.body.id)).status, 423);
    assert.equal((await request(server, "GET", path, "admin", undefined, manager)).status, 200);

    // Clean ClamAV scan with unparseable/image-only PDF stays malware_status='clean' with empty extracted_text:
    // original remains downloadable, while AI drafting refuses it.
    outcome = "clean";
    const imageOnly = await upload(Buffer.from("%PDF-1.4\n%image-only-no-text-stream\n%%EOF\n"));
    assert.equal(imageOnly.status, 201);
    const imageOnlyDone = await waitForScan(imageOnly.body.id);
    assert.equal(imageOnlyDone.malwareStatus, "clean");
    assert.equal(imageOnlyDone.extractedText, "");
    const imageOnlyMeta = ((await request(server, "GET", path, "admin", undefined, manager)).body as {
      plans: { id: number; malwareStatus: string; hasExtractedText: boolean; malwareMessage: string }[];
    }).plans.find((p) => p.id === imageOnly.body.id);
    assert.equal(imageOnlyMeta?.malwareStatus, "clean");
    assert.equal(imageOnlyMeta?.hasExtractedText, false);
    assert.match(imageOnlyMeta?.malwareMessage ?? "", /no text could be extracted/i);
    assert.equal((await request(server, "GET", `${path}/plans/${imageOnly.body.id}/download`, "staff", undefined, assigned)).status, 200);
    assert.equal((await draft(imageOnly.body.id)).status, 413);

    const [legacy] = await db.insert(clientPlansTable).values({
      clientId, objectKey: randomUUID(), fileName: "legacy.pdf", fileSize: pdf.length,
      contentType: "application/pdf", extractedText: "pre-scan text",
    }).returning();
    const pending = await request(server, "GET", path, "admin", undefined, manager);
    const pendingPlan = (pending.body as { plans: { id: number; scanRetryAvailable: boolean; malwareMessage: string }[] }).plans.find(p => p.id === legacy.id);
    assert.equal(pendingPlan?.scanRetryAvailable, true, "legacy pending plans expose a manager scan trigger");
    assert.match(pendingPlan?.malwareMessage ?? "", /start the check/);
    await db.update(clientPlansTable).set({ malwareScanStartedAt: new Date(), malwareScanToken: randomUUID() })
      .where(eq(clientPlansTable.id, legacy.id));
    const active = await request(server, "GET", path, "admin", undefined, manager);
    assert.equal((active.body as { plans: { id: number; scanRetryAvailable: boolean }[] }).plans.find(p => p.id === legacy.id)?.scanRetryAvailable, false);
    assert.equal((await request(server, "POST", `${path}/plans/${legacy.id}/scan`, "admin", undefined, manager)).status, 409,
      "a valid in-flight lease cannot be stolen");
    await db.update(clientPlansTable).set({ malwareScanStartedAt: new Date(Date.now() - 11 * 60_000) })
      .where(eq(clientPlansTable.id, legacy.id));
    const interrupted = await request(server, "GET", path, "admin", undefined, manager);
    const interruptedPlan = (interrupted.body as { plans: { id: number; scanRetryAvailable: boolean; malwareMessage: string }[] }).plans.find(p => p.id === legacy.id);
    assert.equal(interruptedPlan?.scanRetryAvailable, true);
    assert.match(interruptedPlan?.malwareMessage ?? "", /interrupted/);
    assert.equal((await request(server, "POST", `${path}/plans/${legacy.id}/scan`, "staff", undefined, assigned)).status, 403);
    assert.equal((await request(server, "GET", `${path}/plans/${legacy.id}/download`, "staff", undefined, assigned)).status, 423);
    assert.equal((await draft(legacy.id)).status, 423);
    outcome = "clean";
    assert.equal((await request(server, "POST", `${path}/plans/${legacy.id}/scan`, "admin", undefined, manager)).status, 200);
    assert.equal((await waitForScan(legacy.id)).malwareStatus, "error",
      "a missing original never becomes clean");
    // Storage keys are UUIDs, not plan IDs; copy an actual saved object into
    // this pre-scan version's private path to exercise the legacy retry.
    const samplePath = [...objects.keys()][0];
    assert.ok(samplePath);
    objects.set(samplePath.replace(/[^/]+$/, legacy.objectKey), pdf);
    const legacyRetry = await request(server, "POST", `${path}/plans/${legacy.id}/scan`, "admin", undefined, manager);
    assert.equal(legacyRetry.status, 200);
    assert.equal((legacyRetry.body as { malwareStatus: string }).malwareStatus, "pending");
    const legacyDone = await waitForScan(legacy.id);
    assert.equal(legacyDone.malwareStatus, "clean");
    assert.equal(legacyDone.extractedText.includes("Consent"), true);
    assert.equal((await request(server, "GET", `${path}/plans/${legacy.id}/download`, "staff", undefined, assigned)).status, 200);

    // Manager-only bulk retry endpoint queues stuck expired-lease plans and finishes them sequentially.
    const [stuckPlan] = await db.insert(clientPlansTable).values({
      clientId, objectKey: randomUUID(), fileName: "stuck.pdf", fileSize: pdf.length,
      contentType: "application/pdf", malwareStatus: "pending",
      malwareScanStartedAt: new Date(Date.now() - 12 * 60_000), extractedText: "",
    }).returning();
    objects.set(samplePath.replace(/[^/]+$/, stuckPlan.objectKey), pdf);
    assert.equal((await request(server, "POST", "/clients/plans/scan-stuck", "none")).status, 401);
    assert.equal((await request(server, "POST", "/clients/plans/scan-stuck", "staff", undefined, assigned)).status, 403);
    const stuckRes = await request(server, "POST", "/clients/plans/scan-stuck", "admin", undefined, manager);
    assert.equal(stuckRes.status, 200);
    assert.ok((stuckRes.body as { queuedPlans: { id: number; clientId: number }[] }).queuedPlans.some((p) => p.id === stuckPlan.id));
    assert.equal((stuckRes.body as { queuedPlans: { clientId: number }[] }).queuedPlans.some((p) => p.clientId === 9), false);
    const stuckDone = await waitForScan(stuckPlan.id);
    assert.equal(stuckDone.malwareStatus, "clean");
    assert.ok(stuckDone.extractedText.includes("Consent"));
  } finally {
    if (clientId) await db.delete(clientsTable).where(eq(clientsTable.id, clientId));
    await db.delete(usersTable).where(eq(usersTable.id, manager));
    await db.delete(usersTable).where(eq(usersTable.id, assigned));
    await db.delete(usersTable).where(eq(usersTable.id, stranger));
    await close(server);
    scanner.mock.restore();
    batchScanner.mock.restore();
    bucket.mock.restore();
  }
});

test("manager-only profiles remain separate from assigned care plans, with version checks", async () => {
  const server = await listen();
  const manager = randomUUID();
  const objects = new Map<string, Buffer>();
  const bucket = mock.method(objectStorageClient, "bucket", (() => ({
    file: (path: string) => ({
      save: async (bytes: Buffer) => { objects.set(path, Buffer.from(bytes)); },
      delete: async () => { objects.delete(path); },
      createReadStream: () => objects.has(path)
        ? Readable.from([objects.get(path)!])
        : Readable.from((async function* () { throw new Error("missing object"); })()),
    }),
  })) as unknown as typeof objectStorageClient.bucket);
  let id: string | undefined;
  let careId: number | undefined;
  let observedQuarantine = false;
  const scanner = mock.method(sourceMalwareScanner, "scanSourceBytes", async () => {
    if (careId) observedQuarantine = (await db.select().from(clientPlansTable)
      .where(eq(clientPlansTable.clientId, careId))).some((plan) => plan.malwareStatus === "pending" && !plan.extractedText);
    return "clean" as const;
  });
  try {
    await db.insert(usersTable).values({ id: manager, role: "admin" });
    const base = "/client-profiles";
    for (const method of ["GET", "POST"] as const) {
      assert.equal((await request(server, method, base, "none", method === "POST" ? { name: "Private" } : undefined)).status, 401);
      assert.equal((await request(server, method, base, "staff", method === "POST" ? { name: "Private" } : undefined)).status, 403);
    }
    const created = await request(server, "POST", base, "admin", { name: "Draft", sections: { carePlan: "Initial" } }, manager);
    assert.equal(created.status, 201);
    id = (created.body as { id: string }).id;
    assert.equal((created.body as { version: number }).version, 1);
    const path = `${base}/${id}`;
    assert.equal((await request(server, "GET", path, "staff")).status, 403);
    assert.equal((await request(server, "GET", path, "admin", undefined, manager)).status, 200);
    const care = await request(server, "POST", "/clients", "admin", { name: "Linked care client", reference: `TEST-${randomUUID()}` }, manager);
    assert.equal(care.status, 201);
    careId = (care.body as { id: number }).id;
    const originals = `/clients/${careId}/linked-source-documents`;
    assert.equal((await request(server, "GET", originals, "none")).status, 401);
    assert.equal((await request(server, "GET", originals, "staff")).status, 403);
    assert.deepEqual((await request(server, "GET", originals, "admin", undefined, manager)).body, { documents: [] },
      "unlinked profile originals are not offered as plan versions");
    await db.insert(clientProfileSharesTable).values({ profileId: id, careClientId: careId });
    const sourceKey = randomUUID();
    const sourcePdf = carePlanPdf("Ask for consent before planned care.");
    const [source] = await db.insert(clientSourceDocumentsTable).values({
      clientId: id, fileName: "original.pdf", fileSize: sourcePdf.length, contentType: "application/pdf",
      objectKey: sourceKey, scanStatus: "clean", scannedAt: new Date(), extractedText: "Ask for consent before planned care.",
    }).returning();
    const { sourceFile } = await import("../lib/clientSourceDocuments");
    await sourceFile(sourceKey).save(sourcePdf);
    const [pending] = await db.insert(clientSourceDocumentsTable).values({
      clientId: id, fileName: "pending.pdf", fileSize: 30, contentType: "application/pdf",
      objectKey: randomUUID(), scanStatus: "pending",
    }).returning();
    const linked = await request(server, "GET", originals, "admin", undefined, manager);
    assert.equal(linked.status, 200);
    assert.deepEqual((linked.body as { documents: { id: string; profileId: string; scanStatus: string }[] }).documents
      .map((row) => [row.id, row.profileId, row.scanStatus]).sort(), [
        [source.id, id, "clean"], [pending.id, id, "pending"],
      ].sort());
    assert.equal(((await request(server, "GET", `/clients/${careId}`, "admin", undefined, manager)).body as { plans: unknown[] }).plans.length, 0,
      "profile sources are not implicitly imported as care plans");
    assert.equal((await request(server, "POST", `/clients/${careId}/draft`, "admin",
      { planId: source.id, question: "Draft?", acknowledged: true }, manager)).status, 400,
      "source document UUID is not a care plan version ID");
    const copyPath = `${originals}/${source.id}/copy-to-plan`;
    const confirmation = { confirmedCarePlan: true };
    assert.equal((await request(server, "POST", copyPath, "none", confirmation)).status, 401);
    assert.equal((await request(server, "POST", copyPath, "staff", confirmation)).status, 403);
    assert.equal((await request(server, "POST", copyPath, "admin", { confirmedCarePlan: false }, manager)).status, 400);
    assert.equal((await request(server, "POST", `${originals}/${pending.id}/copy-to-plan`, "admin", confirmation, manager)).status, 423);
    const other = await request(server, "POST", "/clients", "admin",
      { name: "Other", reference: `TEST-${randomUUID()}` }, manager);
    assert.equal(other.status, 201);
    const otherId = (other.body as { id: number }).id;
    try {
      assert.equal((await request(server, "POST", `/clients/${otherId}/linked-source-documents/${source.id}/copy-to-plan`,
        "admin", confirmation, manager)).status, 404, "a source cannot cross the current share link");
    } finally { await db.delete(clientsTable).where(eq(clientsTable.id, otherId)); }
    const copied = await request(server, "POST", copyPath, "admin", confirmation, manager);
    assert.equal(copied.status, 201, JSON.stringify(copied.body));
    const planId = (copied.body as { id: number; malwareStatus: string }).id;
    assert.equal((copied.body as { malwareStatus: string }).malwareStatus, "pending",
      "copy-to-plan responds immediately with pending while its independent care-plan scan runs in background");
    for (let i = 0; i < 60; i++) {
      const [row] = await db.select().from(clientPlansTable).where(eq(clientPlansTable.id, planId));
      if (row && row.malwareStatus !== "pending") break;
      await new Promise((r) => setTimeout(r, 25));
    }
    assert.equal(observedQuarantine, true, "the copied version is persisted as pending before its own scan runs");
    assert.notEqual((await db.select().from(clientPlansTable).where(eq(clientPlansTable.id, planId)))[0]?.objectKey, sourceKey);
    assert.equal((await request(server, "GET", `/clients/${careId}/plans/${planId}/download`, "admin", undefined, manager)).status, 200);
    assert.equal(((await request(server, "GET", `/clients/${careId}`, "admin", undefined, manager)).body as {
      plans: { id: number; malwareStatus: string }[];
    }).plans.find((p) => p.id === planId)?.malwareStatus, "clean");
    assert.equal((await request(server, "POST", `/clients/${careId}/draft`, "admin",
      { planId, question: "What is the planned support?", acknowledged: false }, manager)).status, 400,
      "AI still requires separate explicit acknowledgement");
    assert.equal((await db.select().from(clientSourceDocumentsTable).where(eq(clientSourceDocumentsTable.id, source.id)))[0]?.scanStatus, "clean",
      "source remains untouched");
    assert.equal((await request(server, "POST", base, "admin", { name: "No", sections: { unexpected: "x" } }, manager)).status, 400);
    const updated = await request(server, "PATCH", path, "admin", { version: 1, sections: { aboutMe: "Updated" } }, manager);
    assert.equal(updated.status, 200);
    assert.equal((updated.body as { version: number }).version, 2);
    assert.equal((updated.body as { sections: { carePlan: string } }).sections.carePlan, "Initial");
    assert.equal((await request(server, "PATCH", path, "admin", { version: 1, name: "Stale" }, manager)).status, 409);
    assert.equal((await request(server, "DELETE", `${path}?version=1`, "admin", undefined, manager)).status, 409);
    assert.equal((await request(server, "DELETE", `${path}?version=2`, "admin", undefined, manager)).status, 204);
    id = undefined;
  } finally {
    if (id) await db.delete(clientProfilesTable).where(eq(clientProfilesTable.id, id));
    if (careId) await db.delete(clientsTable).where(eq(clientsTable.id, careId));
    await db.delete(usersTable).where(eq(usersTable.id, manager));
    await close(server);
    scanner.mock.restore();
    bucket.mock.restore();
  }
});

test("care client archive and restore are manager-only, idempotent, and hide archived rows from staff", async () => {
  const { migrateCareClientArchiveColumns } = await import("../lib/careClientArchiveMigration");
  await migrateCareClientArchiveColumns();
  const server = await listen();
  const manager = `mgr-arch-${randomUUID()}`;
  const staff = `staff-arch-${randomUUID()}`;
  let clientId: number | undefined;
  try {
    await db.insert(usersTable).values([
      { id: manager, firstName: "Manager", lastName: "One", role: "admin" },
      { id: staff, firstName: "Carer", lastName: "One", role: "staff" },
    ]);
    const created = await request(server, "POST", "/clients", "admin", {
      name: "Archive Test Client", reference: `TEST-ARCH-${randomUUID().slice(0, 8)}`,
    }, manager);
    assert.equal(created.status, 201);
    const createdBody = created.body as { id: number; archivedAt: string | null; archivedBy: string | null; archivedReason: string | null };
    clientId = createdBody.id;
    assert.equal(createdBody.archivedAt, null);
    assert.equal(createdBody.archivedBy, null);
    assert.equal(createdBody.archivedReason, null);

    // Assign staff so they can see the active client
    assert.equal((await request(server, "PUT", `/clients/${clientId}/assignments`, "admin", { staffIds: [staff] }, manager)).status, 200);
    assert.equal((await request(server, "GET", `/clients/${clientId}`, "staff", undefined, staff)).status, 200);
    assert.equal(((await request(server, "GET", "/clients", "staff", undefined, staff)).body as { id: number }[]).some((c) => c.id === clientId), true);

    // Access control & validation
    assert.equal((await request(server, "POST", `/clients/${clientId}/archive`, "none")).status, 401);
    assert.equal((await request(server, "POST", `/clients/${clientId}/archive`, "staff", {}, staff)).status, 403);
    assert.equal((await request(server, "POST", `/clients/${clientId}/restore`, "staff", {}, staff)).status, 403);
    assert.equal((await request(server, "POST", "/clients/bad/archive", "admin", {}, manager)).status, 400);
    assert.equal((await request(server, "POST", "/clients/999999999/archive", "admin", {}, manager)).status, 404);
    assert.equal((await request(server, "POST", `/clients/${clientId}/archive`, "admin", { reason: "x".repeat(501) }, manager)).status, 400);

    // Archive with reason
    const archived = await request(server, "POST", `/clients/${clientId}/archive`, "admin", { reason: "  Service ended  " }, manager);
    assert.equal(archived.status, 200);
    const archBody = archived.body as { archivedAt: string | null; archivedBy: string | null; archivedReason: string | null };
    assert.ok(archBody.archivedAt);
    assert.equal(archBody.archivedBy, manager);
    assert.equal(archBody.archivedReason, "Service ended");

    // Idempotent second archive preserves original timestamp & reason
    const archivedAgain = await request(server, "POST", `/clients/${clientId}/archive`, "admin", { reason: "Different reason" }, manager);
    assert.equal(archivedAgain.status, 200);
    const archAgainBody = archivedAgain.body as { archivedAt: string | null; archivedReason: string | null };
    assert.equal(archAgainBody.archivedAt, archBody.archivedAt);
    assert.equal(archAgainBody.archivedReason, "Service ended");

    // Default list hides archived from managers & staff; includeArchived=true works ONLY for managers
    assert.equal(((await request(server, "GET", "/clients", "admin", undefined, manager)).body as { id: number }[]).some((c) => c.id === clientId), false);
    assert.equal(((await request(server, "GET", "/clients?includeArchived=true", "admin", undefined, manager)).body as { id: number }[]).some((c) => c.id === clientId), true);
    assert.equal(((await request(server, "GET", "/clients", "staff", undefined, staff)).body as { id: number }[]).some((c) => c.id === clientId), false);
    assert.equal(((await request(server, "GET", "/clients?includeArchived=true", "staff", undefined, staff)).body as { id: number }[]).some((c) => c.id === clientId), false);

    // Detail: manager still sees archived client (audit trail); staff gets 404
    const mgrDetail = await request(server, "GET", `/clients/${clientId}`, "admin", undefined, manager);
    assert.equal(mgrDetail.status, 200);
    assert.equal((mgrDetail.body as { archivedReason: string | null }).archivedReason, "Service ended");
    assert.equal((await request(server, "GET", `/clients/${clientId}`, "staff", undefined, staff)).status, 404);

    // Restore clears archive fields and is idempotent; staff assignment was preserved
    const restored = await request(server, "POST", `/clients/${clientId}/restore`, "admin", {}, manager);
    assert.equal(restored.status, 200);
    const restBody = restored.body as { archivedAt: string | null; archivedBy: string | null; archivedReason: string | null };
    assert.equal(restBody.archivedAt, null);
    assert.equal(restBody.archivedBy, null);
    assert.equal(restBody.archivedReason, null);
    assert.equal((await request(server, "POST", `/clients/${clientId}/restore`, "admin", {}, manager)).status, 200);
    assert.equal((await request(server, "GET", `/clients/${clientId}`, "staff", undefined, staff)).status, 200);
  } finally {
    if (clientId) await db.delete(clientsTable).where(eq(clientsTable.id, clientId));
    await db.delete(usersTable).where(eq(usersTable.id, manager));
    await db.delete(usersTable).where(eq(usersTable.id, staff));
    await close(server);
  }
});