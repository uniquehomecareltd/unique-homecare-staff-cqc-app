import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { mock } from "node:test";
import { eq, sql } from "drizzle-orm";
import { clientProfilesTable, clientProfileRevisionsTable, clientSourceDocumentsTable, clientCrossChecksTable, db, usersTable } from "@workspace/db";
import { openai } from "@workspace/integrations-openai-ai-server";
import { close, listen, request } from "../test/authenticated-request";
import { migrateSourceScanColumns } from "../lib/sourceScanMigration";

test("manager-only immutable profile history, unknown baseline, concurrent edits, safe restore and deletion", async () => {
  await db.execute(sql`CREATE TABLE IF NOT EXISTS client_source_documents (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(), client_id uuid NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
    file_name varchar(255) NOT NULL, file_size integer NOT NULL, content_type varchar(120) NOT NULL,
    object_key uuid NOT NULL UNIQUE, uploaded_at timestamptz NOT NULL DEFAULT now()
  )`);
  await db.execute(sql`CREATE TABLE IF NOT EXISTS client_source_cleanup (
    object_key uuid PRIMARY KEY, enqueued_at timestamptz NOT NULL DEFAULT now(),
    attempts integer NOT NULL DEFAULT 0, last_attempt_at timestamptz
  )`);
  await migrateSourceScanColumns();
  const server = await listen();
  const manager = randomUUID(), staff = randomUUID();
  const createdIds: string[] = [];
  const send = (method: string, path: string, body?: unknown, role: "admin" | "staff" | "none" = "admin") =>
    request(server, method, path, role, body, role === "staff" ? staff : manager);
  try {
    await db.insert(usersTable).values([
      { id: manager, role: "admin", firstName: "Mara", lastName: "Editor" },
      { id: staff, role: "staff", firstName: "Not", lastName: "Manager" },
    ]);
    const legacy = await db.insert(clientProfilesTable).values({
      name: "Existing", version: 5, status: "reviewed", reviewNotes: "historic care",
    }).returning();
    createdIds.push(legacy[0].id);
    const legacyPath = `/client-profiles/${legacy[0].id}`;
    for (const [method, path, body] of [
      ["GET", `${legacyPath}/revisions`, undefined],
      ["GET", `${legacyPath}/revisions/5`, undefined],
      ["POST", `${legacyPath}/revisions/5/restore`, { version: 5 }],
    ] as const) {
      assert.equal((await send(method, path, body, "none")).status, 401);
      assert.equal((await send(method, path, body, "staff")).status, 403);
    }
    assert.equal((await send("GET", "/client-profiles/bad/revisions")).status, 400);
    assert.equal((await send("GET", `${legacyPath}/revisions/0`)).status, 400);
    assert.equal((await send("GET", `/client-profiles/${randomUUID()}/revisions`)).status, 404);
    const baselineList = await send("GET", `${legacyPath}/revisions`);
    assert.equal(baselineList.status, 200);
    const baselinePage = baselineList.body as { items: Array<{ version: number; action: string; actorId: string | null; actorName: string | null; createdAt: string }>; nextBeforeVersion: number | null };
    assert.equal(baselinePage.nextBeforeVersion, null);
    assert.equal(baselinePage.items.length, 1);
    const baseline = baselinePage.items[0];
    assert.deepEqual({ version: baseline.version, action: baseline.action, actorId: baseline.actorId, actorName: baseline.actorName },
      { version: 5, action: "baseline", actorId: null, actorName: null });
    assert.equal(baseline.createdAt, legacy[0].updatedAt.toISOString(),
      "baseline time is the original saved time, not when history was opened");
    assert.equal(Array.isArray((await send("GET", `${legacyPath}/revisions`)).body), false);
    assert.equal((await db.select().from(clientProfileRevisionsTable).where(eq(clientProfileRevisionsTable.clientId, legacy[0].id))).length, 1);
    assert.equal((await send("GET", `${legacyPath}/revisions/4`)).status, 404, "unknown earlier edits must not be invented");

    const created = await send("POST", "/client-profiles", {
      name: "Current", status: "reviewed", sections: { carePlan: "Original plan" },
    });
    assert.equal(created.status, 201);
    const first = created.body as { id: string; version: number; status: string; sections: { carePlan: string; contacts: string } };
    createdIds.push(first.id);
    const path = `/client-profiles/${first.id}`;
    const revision1 = await send("GET", `${path}/revisions/1`);
    assert.equal(revision1.status, 200);
    const original = revision1.body as { actorId: string; actorName: string; action: string; snapshot: typeof first };
    assert.equal(original.actorId, manager);
    assert.equal(original.actorName, "Mara Editor");
    assert.equal(original.action, "create");
    assert.equal(original.snapshot.status, "reviewed");
    assert.equal(original.snapshot.sections.carePlan, "Original plan");
    await db.update(usersTable).set({ firstName: "Updated" }).where(eq(usersTable.id, manager));
    assert.equal(((await send("GET", `${path}/revisions/1`)).body as { actorName: string }).actorName, "Mara Editor",
      "display names are snapshotted, not joined to the current user record");
    await db.update(usersTable).set({ role: "staff" }).where(eq(usersTable.id, manager));
    assert.equal((await send("PATCH", path, { version: 1, name: "Forbidden" })).status, 403,
      "a stale manager session cannot write after demotion");
    assert.equal((await send("GET", `${path}/revisions`)).status, 403);
    await db.update(usersTable).set({ role: "admin", firstName: "Mara" }).where(eq(usersTable.id, manager));

    const [a, b] = await Promise.all([
      send("PATCH", path, { version: 1, sections: { contacts: "Contact A" } }),
      send("PATCH", path, { version: 1, reviewNotes: "A competing change" }),
    ]);
    assert.deepEqual([a.status, b.status].sort(), [200, 409]);
    assert.equal((await send("PATCH", path, { version: 1, name: "Stale" })).status, 409);
    const changed = await send("GET", path);
    const current = changed.body as typeof first & { reviewNotes: string };
    assert.equal(current.version, 2);
    assert.equal((await send("GET", `${path}/revisions/2`)).status, 200);
    assert.equal((await send("POST", `${path}/revisions/1/restore`, { version: 1 })).status, 409);
    assert.equal((await send("POST", `${path}/revisions/999/restore`, { version: 2 })).status, 404);
    assert.equal((await send("POST", `${path}/revisions/1/restore`, { version: 2, status: "reviewed" })).status, 400);

    const objectKey = randomUUID();
    const [document] = await db.insert(clientSourceDocumentsTable).values({
      clientId: first.id, fileName: "original.pdf", contentType: "application/pdf", fileSize: 10, objectKey,
    }).returning();
    const restored = await send("POST", `${path}/revisions/1/restore`, { version: 2 });
    assert.equal(restored.status, 200);
    const restoredClient = restored.body as typeof first;
    assert.equal(restoredClient.version, 3);
    assert.equal(restoredClient.status, "draft", "restored content must require review");
    assert.equal(restoredClient.sections.carePlan, "Original plan");
    assert.equal(restoredClient.sections.contacts, "");
    const historyPage = (await send("GET", `${path}/revisions`)).body as { items: Array<{
      version: number; action: string; restoredFromVersion: number | null; actorId: string; actorName: string;
    }>; nextBeforeVersion: number | null };
    assert.equal(historyPage.nextBeforeVersion, null);
    const history = historyPage.items;
    assert.deepEqual(history.map(({ version, action }) => [version, action]), [[3, "restore"], [2, "update"], [1, "create"]]);
    assert.equal(history[0].restoredFromVersion, 1);
    assert.equal(history[0].actorId, manager);
    assert.equal(history[0].actorName, "Mara Editor");
    assert.equal(((await send("GET", `${path}/revisions/2`)).body as { snapshot: typeof first }).snapshot.version, 2,
      "prior snapshot must be retained unchanged");
    assert.equal((await db.select().from(clientSourceDocumentsTable).where(eq(clientSourceDocumentsTable.id, document.id)))[0].objectKey, objectKey);

    const rolledBack = mock.method(db, "transaction", (async (work: Parameters<typeof db.transaction>[0]) =>
      dbTransaction(async (tx) => {
        await work(tx);
        throw new Error("sensitive clinical database detail");
      })) as typeof db.transaction);
    try {
      const failure = await send("PATCH", path, { version: 3, name: "Uncommitted" });
      assert.equal(failure.status, 500);
      assert.ok(!JSON.stringify(failure.body).includes("sensitive clinical"));
    } finally { rolledBack.mock.restore(); }
    assert.equal(((await send("GET", path)).body as typeof first).version, 3);
    assert.equal((await db.select().from(clientProfileRevisionsTable).where(eq(clientProfileRevisionsTable.clientId, first.id))).length, 3);
    const restoreRollback = mock.method(db, "transaction", (async (work: Parameters<typeof db.transaction>[0]) =>
      dbTransaction(async (tx) => {
        await work(tx);
        throw new Error("sensitive clinical restore detail");
      })) as typeof db.transaction);
    try {
      const failure = await send("POST", `${path}/revisions/1/restore`, { version: 3 });
      assert.equal(failure.status, 500);
      assert.ok(!JSON.stringify(failure.body).includes("sensitive clinical"));
    } finally { restoreRollback.mock.restore(); }
    assert.equal(((await send("GET", path)).body as typeof first).version, 3);
    assert.equal((await db.select().from(clientProfileRevisionsTable).where(eq(clientProfileRevisionsTable.clientId, first.id))).length, 3);
    assert.equal((await send("DELETE", `${path}?version=2`)).status, 409);
    assert.equal((await send("DELETE", `${path}?version=3`)).status, 204);
    assert.equal((await db.select().from(clientProfileRevisionsTable).where(eq(clientProfileRevisionsTable.clientId, first.id))).length, 0);
    assert.equal((await db.select().from(clientSourceDocumentsTable).where(eq(clientSourceDocumentsTable.id, document.id))).length, 0);
    assert.equal((await send("GET", `${path}/revisions`)).status, 404);

    const legacyEdit = await send("PATCH", legacyPath, { version: 5, reviewNotes: "New notes" });
    assert.equal(legacyEdit.status, 200);
    const legacyHistory = ((await send("GET", `${legacyPath}/revisions`)).body as {
      items: Array<{ action: string; actorId: string | null; version: number }>; nextBeforeVersion: number | null;
    }).items;
    assert.deepEqual(legacyHistory.map((r) => [r.version, r.action, r.actorId]), [[6, "update", manager], [5, "baseline", null]]);
  } finally {
    for (const id of createdIds) await db.delete(clientProfilesTable).where(eq(clientProfilesTable.id, id));
    await db.delete(usersTable).where(eq(usersTable.id, manager));
    await db.delete(usersTable).where(eq(usersTable.id, staff));
    await close(server);
  }
});

test("profile revision cursor pagination stays stable across new edits and returns metadata only", async () => {
  const server = await listen();
  const manager = randomUUID(), staff = randomUUID();
  let clientId: string | undefined;
  const send = (method: string, path: string, body?: unknown, role: "admin" | "staff" | "none" = "admin") =>
    request(server, method, path, role, body, role === "staff" ? staff : manager);
  type Revision = {
    version: number; actorId: string | null; actorName: string | null;
    createdAt: string; action: string; restoredFromVersion: number | null;
  };
  type Page = { items: Revision[]; nextBeforeVersion: number | null };
  try {
    await db.insert(usersTable).values([
      { id: manager, role: "admin", firstName: "Page", lastName: "Manager" },
      { id: staff, role: "staff", firstName: "Page", lastName: "Staff" },
    ]);
    const created = await send("POST", "/client-profiles", { name: "Paged history", sections: { carePlan: "Private care details" } });
    assert.equal(created.status, 201);
    clientId = (created.body as { id: string }).id;
    const path = `/client-profiles/${clientId}`;
    for (let version = 1; version < 27; version++) {
      const edited = await send("PATCH", path, { version, reviewNotes: `Edit ${version + 1}` });
      assert.equal(edited.status, 200, `edit producing version ${version + 1}`);
    }

    const defaultResponse = await send("GET", `${path}/revisions`);
    assert.equal(defaultResponse.status, 200);
    const defaultPage = defaultResponse.body as Page;
    assert.deepEqual(defaultPage.items.map((item) => item.version), Array.from({ length: 25 }, (_, i) => 27 - i));
    assert.equal(defaultPage.nextBeforeVersion, 3);
    assert.deepEqual(Object.keys(defaultPage).sort(), ["items", "nextBeforeVersion"]);
    for (const item of defaultPage.items) {
      assert.deepEqual(Object.keys(item).sort(), ["action", "actorId", "actorName", "createdAt", "restoredFromVersion", "version"]);
      assert.equal(item.actorId, manager);
      assert.equal(item.actorName, "Page Manager");
      assert.ok(!Number.isNaN(Date.parse(item.createdAt)));
    }
    assert.equal(defaultPage.items[0].action, "update");
    assert.equal(defaultPage.items[24].action, "update");

    assert.equal((await send("GET", `${path}/revisions?limit=101`)).status, 400);
    for (const query of [
      "limit=0", "limit=-1", "limit=1.5", "limit=1e2", "limit=abc", "limit=2147483648", "limit=",
      "beforeVersion=0", "beforeVersion=-1", "beforeVersion=1.5", "beforeVersion=1e2", "beforeVersion=abc",
      "beforeVersion=2147483648", "beforeVersion=",
    ]) {
      assert.equal((await send("GET", `${path}/revisions?${query}`)).status, 400, query);
    }
    const maxResponse = await send("GET", `${path}/revisions?limit=100&beforeVersion=2147483647`);
    assert.equal(maxResponse.status, 200);
    assert.deepEqual((maxResponse.body as Page).items.map((item) => item.version),
      Array.from({ length: 27 }, (_, i) => 27 - i));
    assert.equal((maxResponse.body as Page).nextBeforeVersion, null);

    for (const role of ["none", "staff"] as const) {
      assert.equal((await send("GET", `${path}/revisions?limit=2&beforeVersion=20`, undefined, role)).status,
        role === "none" ? 401 : 403);
    }
    await db.update(usersTable).set({ role: "staff" }).where(eq(usersTable.id, manager));
    assert.equal((await send("GET", `${path}/revisions?limit=2`)).status, 403, "demoted managers cannot page history");
    await db.update(usersTable).set({ role: "admin" }).where(eq(usersTable.id, manager));

    const firstResponse = await send("GET", `${path}/revisions?limit=10`);
    assert.equal(firstResponse.status, 200);
    const firstPage = firstResponse.body as Page;
    assert.deepEqual(firstPage.items.map((item) => item.version), Array.from({ length: 10 }, (_, i) => 27 - i));
    assert.equal(firstPage.nextBeforeVersion, 18);

    const concurrentEdit = await send("PATCH", path, { version: 27, reviewNotes: "Added after the first page" });
    assert.equal(concurrentEdit.status, 200);
    assert.equal((concurrentEdit.body as { version: number }).version, 28);

    const seen = [...firstPage.items.map((item) => item.version)];
    let cursor: number | null = firstPage.nextBeforeVersion as number | null;
    while (cursor !== null) {
      const response = await send("GET", `${path}/revisions?limit=10&beforeVersion=${cursor}`);
      assert.equal(response.status, 200);
      const page = response.body as Page;
      assert.ok(page.items.length > 0 && page.items.length <= 10);
      assert.ok(page.items.every((item) => item.version < cursor!), "cursor excludes its own version");
      seen.push(...page.items.map((item) => item.version));
      cursor = page.nextBeforeVersion;
    }
    assert.deepEqual(seen, Array.from({ length: 27 }, (_, i) => 27 - i),
      "later edits never duplicate or skip revisions in an in-progress traversal");
    assert.equal(new Set(seen).size, 27);
    const newest = await send("GET", `${path}/revisions?limit=1`);
    assert.equal(newest.status, 200);
    assert.deepEqual((newest.body as Page).items.map((item) => item.version), [28]);
    assert.equal((newest.body as Page).nextBeforeVersion, 28);

    const tail = await send("GET", `${path}/revisions?limit=10&beforeVersion=2`);
    assert.equal(tail.status, 200);
    assert.deepEqual((tail.body as Page).items.map((item) => item.version), [1]);
    assert.equal((tail.body as Page).nextBeforeVersion, null);
    const empty = await send("GET", `${path}/revisions?limit=10&beforeVersion=1`);
    assert.equal(empty.status, 200);
    assert.deepEqual(empty.body, { items: [], nextBeforeVersion: null });
  } finally {
    if (clientId) await db.delete(clientProfilesTable).where(eq(clientProfilesTable.id, clientId));
    await db.delete(usersTable).where(eq(usersTable.id, manager));
    await db.delete(usersTable).where(eq(usersTable.id, staff));
    await close(server);
  }
});

test("manual profile saves return without AI; consented cross-check GET resumes and rejects stale in-flight findings", async () => {
  const manager = randomUUID(), profileId = randomUUID();
  const server = await listen();
  const path = `/client-profiles/${profileId}`;
  const send = (method: string, suffix = "", body?: unknown) =>
    request(server, method, `${path}${suffix}`, "admin", body, manager);
  let releaseAI = () => {}, aiStarted = () => {};
  const aiGate = new Promise<void>(resolve => { releaseAI = resolve; });
  const started = new Promise<void>(resolve => { aiStarted = resolve; });
  let calls = 0;
  const ai = mock.method(openai.chat.completions, "create", (async (input: { messages: { content: string }[] }) => {
    calls++;
    const payload = JSON.parse(input.messages[1].content) as { profile: { ref: string } };
    aiStarted();
    // Until the test explicitly releases it, this provider cannot resolve.
    await aiGate;
    return { choices: [{ message: { content: JSON.stringify({ findings: [{
      type: "supported", summary: "Synthetic reviewed care-plan evidence",
      sourceRefs: [payload.profile.ref], kloeQuestionId: null,
    }] }) } }] };
  }) as unknown as typeof openai.chat.completions.create);
  let comparison: ReturnType<typeof send> | undefined;
  async function promptly<T>(operation: Promise<T>): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([operation, new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("Manual save waited for the blocked AI provider")), 3000);
      })]);
    } finally { clearTimeout(timer); }
  }
  try {
    await db.insert(usersTable).values({ id: manager, role: "admin" });
    await db.insert(clientProfilesTable).values({
      id: profileId, name: "Synthetic nonblocking save", status: "draft",
      sections: { atAGlance: "", aboutMe: "", carePlan: "Synthetic original plan", dailyRoutines: "",
        healthMedication: "", risksSafeguarding: "", contacts: "", documentsReviews: "" },
    });
    await db.insert(clientCrossChecksTable).values({
      profileId, enabled: 1, consentVersion: 2, acknowledgedAt: new Date(), acknowledgedBy: manager,
      status: "ready", fingerprint: "synthetic-obsolete-fingerprint", profileVersion: 1,
      sourceIds: { feedback: [], spotChecks: [], audits: [], familySurveys: [], responsiveCare: [],
        carePlans: [], sourceDocuments: [] }, findings: [],
    });
    const draftSave = await promptly(send("PATCH", "", { version: 1, sections: { carePlan: "Synthetic manual draft update" } }));
    assert.equal(draftSave.status, 200);
    assert.equal((draftSave.body as { version: number }).version, 2);
    assert.equal(calls, 0, "PATCH must never send profile text to AI");
    const notReviewed = await send("GET", "/cross-check");
    assert.equal((notReviewed.body as { status: string }).status, "not_reviewed");
    assert.equal(calls, 0, "draft eligibility still prevents even explicitly opted-in processing");

    const reviewedSave = await promptly(send("PATCH", "", {
      version: 2, status: "reviewed", sections: { carePlan: "Synthetic manager-reviewed update" },
    }));
    assert.equal(reviewedSave.status, 200);
    assert.equal((reviewedSave.body as { version: number }).version, 3);
    assert.equal(calls, 0, "marking reviewed commits and responds without waiting for comparison");
    comparison = send("GET", "/cross-check");
    await promptly(started);
    assert.equal(calls, 1, "an opted-in manager GET, not PATCH, advances the bounded AI pass");

    const whileComparing = await promptly(send("PATCH", "", {
      version: 3, sections: { carePlan: "Synthetic newer manual edit during comparison" },
    }));
    assert.equal(whileComparing.status, 200);
    assert.equal((whileComparing.body as { version: number }).version, 4);
    assert.equal(calls, 1, "saving during an outstanding AI request must not start another provider call");
    const [saved] = await db.select().from(clientProfilesTable).where(eq(clientProfilesTable.id, profileId));
    assert.equal(saved.sections.carePlan, "Synthetic newer manual edit during comparison");
    assert.equal(saved.version, 4);
    assert.equal((await db.select().from(clientProfileRevisionsTable)
      .where(eq(clientProfileRevisionsTable.clientId, profileId))).length, 4);
    const [settings] = await db.select().from(clientCrossChecksTable).where(eq(clientCrossChecksTable.profileId, profileId));
    assert.equal(settings.enabled, 1);
    assert.equal(settings.consentVersion, 2);
    assert.equal(settings.acknowledgedBy, manager);
    assert.deepEqual(settings.sourceIds, { feedback: [], spotChecks: [], audits: [], familySurveys: [],
      responsiveCare: [], carePlans: [], sourceDocuments: [] }, "manual saves do not alter selections or consent");

    releaseAI();
    const obsolete = await comparison;
    assert.equal(obsolete.status, 200);
    assert.equal((obsolete.body as { status: string }).status, "pending");
    assert.deepEqual((obsolete.body as { findings: unknown[] }).findings, [],
      "the provider result for the pre-save version cannot be published");
    const current = await send("GET", "/cross-check");
    assert.equal(current.status, 200);
    assert.equal((current.body as { status: string }).status, "ready");
    assert.equal((current.body as { profileVersion: number }).profileVersion, 4);
    assert.equal(calls, 2, "pending polling recovers the committed profile version");
    await send("GET", "/cross-check");
    assert.equal(calls, 2, "unchanged ready comparison is not regenerated");
  } finally {
    releaseAI();
    if (comparison) await comparison.catch(() => undefined);
    ai.mock.restore();
    await db.delete(clientProfilesTable).where(eq(clientProfilesTable.id, profileId));
    await db.delete(usersTable).where(eq(usersTable.id, manager));
    await close(server);
  }
});

const dbTransaction = db.transaction.bind(db);