import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { mock } from "node:test";
import { eq } from "drizzle-orm";
import {
  db, clientProfilesTable, clientSourceDocumentsTable, clientDocumentDraftsTable,
  clientProfileSharesTable, clientsTable, careDetailKeys, usersTable,
} from "@workspace/db";
import { openai } from "@workspace/integrations-openai-ai-server";
import { documentSnapshot, DOCUMENT_DRAFT_CONSENT_VERSION } from "../lib/clientDocumentDraft";
import { close, listen, request } from "../test/authenticated-request";

test("partial care approval preserves profile proposals, citations and flags, rebases safely and cannot replay", async () => {
  const manager = randomUUID(), profileId = randomUUID(), sourceId = randomUUID();
  const server = await listen();
  const suggestions = [...careDetailKeys, "aboutMe", "carePlan"].map(section => ({
    section, text: `Synthetic documented ${section}.`, sourceRefs: [`document:${sourceId}`],
  }));
  const flags = [{ kind: "warning", text: "Synthetic planned care is not delivered care.", sourceRefs: [`document:${sourceId}`] }];
  const ai = mock.method(openai.chat.completions, "create", async () => ({
    choices: [{ finish_reason: "stop", message: { content: JSON.stringify({ suggestions, flags }) } }],
  }) as Awaited<ReturnType<typeof openai.chat.completions.create>>);
  let careId: number | undefined;
  try {
    await db.insert(usersTable).values({ id: manager, role: "admin" });
    const [care] = await db.insert(clientsTable).values({
      reference: `SYN-${randomUUID()}`, name: "Synthetic partial approval",
    }).returning();
    careId = care.id;
    await db.insert(clientProfilesTable).values({ id: profileId, name: "Synthetic draft", status: "draft" });
    await db.insert(clientProfileSharesTable).values({ profileId, careClientId: care.id });
    await db.insert(clientSourceDocumentsTable).values({
      id: sourceId, clientId: profileId, objectKey: randomUUID(), fileName: "synthetic.pdf",
      fileSize: 100, contentType: "application/pdf", scanStatus: "clean", extractedText: "Synthetic planned support.",
    });
    const path = `/client-profiles/${profileId}/document-draft`;
    const enabled = await request(server, "PUT", path, "admin", {
      enabled: true, acknowledgeConfidentialAI: true, version: 0,
    }, manager);
    assert.equal(enabled.status, 200);
    const initial = enabled.body as { version: number; profileVersion: number; sourceRefs: unknown[] };
    const input = { version: initial.version, profileVersion: initial.profileVersion, sections: [...careDetailKeys] };
    const approved = await request(server, "POST", `${path}/approve`, "admin", input, manager);
    assert.equal(approved.status, 200);
    const result = approved.body as {
      profile: { version: number; status: string; sections: { aboutMe: string; carePlan: string } };
      draft: { version: number; profileVersion: number; status: string; suggestions: typeof suggestions; sourceRefs: unknown[]; flags: typeof flags };
    };
    assert.equal(result.profile.status, "draft", "care-only approval must not review untouched profile");
    assert.equal(result.profile.sections.aboutMe, "");
    assert.equal(result.profile.sections.carePlan, "");
    assert.equal(result.draft.status, "ready");
    assert.deepEqual(result.draft.suggestions, suggestions.slice(-2));
    assert.deepEqual(result.draft.flags, flags);
    assert.deepEqual(result.draft.sourceRefs, initial.sourceRefs);
    assert.equal(result.draft.profileVersion, result.profile.version);
    assert.equal(result.draft.version, initial.version + 1);
    const [saved] = await db.select().from(clientDocumentDraftsTable).where(eq(clientDocumentDraftsTable.profileId, profileId));
    const snapshot = await documentSnapshot(profileId);
    assert.ok(snapshot && !snapshot.blocked);
    assert.equal(saved.fingerprint, snapshot.fingerprint);
    assert.deepEqual((await request(server, "GET", path, "admin", undefined, manager)).body, result.draft);
    assert.equal(ai.mock.callCount(), 1, "partial approval must not regenerate discarded/approved sections");
    assert.equal((await request(server, "POST", `${path}/approve`, "admin", input, manager)).status, 409);
    assert.equal((await request(server, "POST", `${path}/approve`, "admin", {
      version: result.draft.version, profileVersion: result.profile.version, sections: ["careNeeds"],
    }, manager)).status, 409, "already-consumed sections cannot replay even with fresh versions");
    const last = await request(server, "POST", `${path}/approve`, "admin", {
      version: result.draft.version, profileVersion: result.profile.version, sections: ["aboutMe", "carePlan"],
    }, manager);
    assert.equal(last.status, 200);
    assert.equal((last.body as typeof result).draft.status, "rejected");
    assert.equal((last.body as typeof result).profile.status, "draft", "whole-profile review remains an explicit separate action");
    await request(server, "GET", path, "admin", undefined, manager);
    assert.equal(ai.mock.callCount(), 1, "terminal GET is idempotent");
    const [persisted] = await db.select().from(clientsTable).where(eq(clientsTable.id, care.id));
    for (const key of careDetailKeys) assert.equal((persisted[key].match(/Document review suggestion/g) ?? []).length, 1);
    const finalProfile = (last.body as typeof result).profile;
    const regenerate = await request(server, "POST", `${path}/retry`, "admin", {
      version: (last.body as typeof result).draft.version,
    }, manager);
    assert.equal(regenerate.status, 200, "fully consumed approvals can explicitly regenerate unchanged sources");
    assert.equal(ai.mock.callCount(), 2);
    const [unchanged] = await db.select().from(clientProfilesTable).where(eq(clientProfilesTable.id, profileId));
    assert.equal(unchanged.version, finalProfile.version);
    assert.deepEqual(unchanged.sections, finalProfile.sections);
  } finally {
    ai.mock.restore();
    await db.delete(clientProfilesTable).where(eq(clientProfilesTable.id, profileId));
    if (careId) await db.delete(clientsTable).where(eq(clientsTable.id, careId));
    await db.delete(usersTable).where(eq(usersTable.id, manager));
    await close(server);
  }
});

test("explicit terminal regeneration is consent/version checked, complete-source, concurrent-safe and never applies text", async () => {
  const manager = randomUUID(), staff = randomUUID(), profileId = randomUUID(), sourceId = randomUUID();
  const server = await listen();
  const ai = mock.method(openai.chat.completions, "create", async () => ({
    choices: [{ finish_reason: "stop", message: { content: JSON.stringify({
      suggestions: [{ section: "aboutMe", text: "Synthetic proposal.", sourceRefs: [`document:${sourceId}`] }], flags: [],
    }) } }],
  }) as Awaited<ReturnType<typeof openai.chat.completions.create>>);
  try {
    await db.insert(usersTable).values([{ id: manager, role: "admin" }, { id: staff, role: "staff" }]);
    await db.insert(clientProfilesTable).values({ id: profileId, name: "Synthetic regeneration", status: "draft" });
    await db.insert(clientSourceDocumentsTable).values({
      id: sourceId, clientId: profileId, objectKey: randomUUID(), fileName: "synthetic.pdf",
      fileSize: 150000, contentType: "application/pdf", scanStatus: "clean",
      extractedText: "Synthetic complete-source planned care. ".repeat(4000) + "FINAL SOURCE EVIDENCE",
    });
    const source = await documentSnapshot(profileId);
    assert.ok(source && !source.blocked);
    await db.insert(clientDocumentDraftsTable).values({
      profileId, enabled: 1, consentVersion: DOCUMENT_DRAFT_CONSENT_VERSION,
      acknowledgedAt: new Date(), acknowledgedBy: manager, status: "rejected", version: 10,
      fingerprint: source.fingerprint, profileVersion: source.profileVersion, completedPasses: 9, totalPasses: 9,
    });
    const path = `/client-profiles/${profileId}/document-draft`;
    const [before] = await db.select().from(clientProfilesTable).where(eq(clientProfilesTable.id, profileId));
    await request(server, "GET", path, "admin", undefined, manager);
    assert.equal(ai.mock.callCount(), 0, "consumed/rejected unchanged sources require explicit regeneration");
    assert.equal((await request(server, "POST", `${path}/retry`, "staff", { version: 10 }, staff)).status, 403);
    assert.equal((await request(server, "POST", `${path}/retry`, "admin", { version: 9 }, manager)).status, 409);
    await db.update(clientDocumentDraftsTable).set({ consentVersion: 1 }).where(eq(clientDocumentDraftsTable.profileId, profileId));
    assert.equal((await request(server, "POST", `${path}/retry`, "admin", { version: 10 }, manager)).status, 409);
    await db.update(clientDocumentDraftsTable).set({ consentVersion: DOCUMENT_DRAFT_CONSENT_VERSION }).where(eq(clientDocumentDraftsTable.profileId, profileId));
    await db.update(clientDocumentDraftsTable).set({ enabled: 0 }).where(eq(clientDocumentDraftsTable.profileId, profileId));
    assert.equal((await request(server, "POST", `${path}/retry`, "admin", { version: 10 }, manager)).status, 409);
    await db.update(clientDocumentDraftsTable).set({ enabled: 1, acknowledgedAt: null }).where(eq(clientDocumentDraftsTable.profileId, profileId));
    assert.equal((await request(server, "POST", `${path}/retry`, "admin", { version: 10 }, manager)).status, 409);
    await db.update(clientDocumentDraftsTable).set({ acknowledgedAt: new Date() }).where(eq(clientDocumentDraftsTable.profileId, profileId));
    await db.update(clientSourceDocumentsTable).set({ scanStatus: "pending" }).where(eq(clientSourceDocumentsTable.id, sourceId));
    assert.equal((await request(server, "POST", `${path}/retry`, "admin", { version: 10 }, manager)).status, 409);
    assert.equal(ai.mock.callCount(), 0);
    await db.update(clientSourceDocumentsTable).set({ scanStatus: "clean" }).where(eq(clientSourceDocumentsTable.id, sourceId));
    const attempts = await Promise.all([1, 2].map(() => request(server, "POST", `${path}/retry`, "admin", { version: 10 }, manager)));
    assert.deepEqual(attempts.map(item => item.status).sort(), [200, 409]);
    assert.equal(ai.mock.callCount(), 1);
    const first = attempts.find(item => item.status === 200)!.body as { completedPasses: number; status: string };
    assert.equal(first.completedPasses, 1, "terminal cursor is reset; all source parts are processed anew");
    let state = first;
    for (let pass = 0; pass < 20 && state.status !== "ready"; pass++) {
      state = (await request(server, "GET", path, "admin", undefined, manager)).body as typeof first;
    }
    assert.equal(state.status, "ready");
    assert.match(JSON.stringify(ai.mock.calls.map(call => call.arguments)), /FINAL SOURCE EVIDENCE/);
    const count = ai.mock.callCount();
    await request(server, "GET", path, "admin", undefined, manager);
    assert.equal(ai.mock.callCount(), count, "completed regeneration does not repeat on GET");
    assert.equal((await request(server, "POST", `${path}/retry`, "admin", { version: 11 }, manager)).status, 409, "ready proposals cannot be silently replaced");
    const [after] = await db.select().from(clientProfilesTable).where(eq(clientProfilesTable.id, profileId));
    assert.deepEqual(after, before, "regeneration must not change text or review status");
  } finally {
    ai.mock.restore();
    await db.delete(clientProfilesTable).where(eq(clientProfilesTable.id, profileId));
    await db.delete(usersTable).where(eq(usersTable.id, manager));
    await db.delete(usersTable).where(eq(usersTable.id, staff));
    await close(server);
  }
});