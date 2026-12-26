import assert from "node:assert/strict";
import test, { mock } from "node:test";
import { eq, sql } from "drizzle-orm";
import { db, usersTable, kloesTable, kloeQuestionsTable, evidenceTable, auditsTable,
  auditFindingsTable, actionsTable, responsiveCareTable, serviceReviewsTable } from "@workspace/db";
import type { GeneratedTypes } from "@workspace/api-zod";
import { migrateAuditDrafts } from "../lib/auditDraftMigration";
import { serviceSnapshot, SERVICE_CONSENT_VERSION } from "../lib/serviceReview";
import { auditReviewNarrative } from "../lib/auditDrafts";
import { close, listen, request } from "../test/authenticated-request";

type Workspace = GeneratedTypes.AuditDraftWorkspace;
type Draft = GeneratedTypes.AuditDraft;
const tables = ["users", "service_reviews", "kloes", "kloe_questions", "questionnaires",
  "questionnaire_answers", "questionnaire_evidence_files", "evidence", "actions", "improvements",
  "documents", "client_source_documents", "feedback_records", "monthly_audits", "monthly_audit_checks",
  "visit_spot_checks", "family_surveys", "responsive_care", "care_client_plans", "domains", "audits",
  "audit_findings", "feedback_actions", "monthly_audit_actions", "visit_spot_check_actions", "staff_surveys",
  "service_file_scans", "clients", "client_profile_shares", "staff_survey_answers", "manager_data_reviews"];

test("generated audit narrative keeps every complete summary within edit limits and never silently truncates", () => {
  const findings = Array.from({ length: 15 }, (_, i) => ({ type: "possible_discrepancy" as const,
    summary: `Finding ${i + 1}: `.padEnd(500, "x"), sourceRefs: ["evidence:1"], kloeQuestionId: 1 }));
  const narrative = auditReviewNarrative({ findings, completedAt: new Date("2026-01-01") });
  assert.ok(narrative.notes.length <= 8000);
  assert.ok(narrative.title.length <= 200);
  assert.match(narrative.title, /15 possible-discrepancy suggestions/);
  findings.forEach(f => assert.ok(narrative.notes.includes(f.summary)));
  assert.throws(() => auditReviewNarrative({ findings: [...findings, ...findings],
    completedAt: new Date("2026-01-01") }), /No findings were truncated/);
});

test("isolated manager audit workflow: opt-in, editing, approval/rejection replay, freshness and lineage", async () => {
  await db.transaction(async tx => {
    for (const table of tables)
      await tx.execute(sql.raw(`CREATE TEMP TABLE "${table}" (LIKE public."${table}" INCLUDING DEFAULTS) ON COMMIT DROP`));
    await tx.execute(sql`SET LOCAL search_path TO pg_temp`);
    // Never consume customer-table sequences.
    for (const table of ["audits", "audit_findings", "actions"]) {
      await tx.execute(sql.raw(`CREATE TEMP SEQUENCE "${table}_test_seq" START 1000`));
      await tx.execute(sql.raw(`ALTER TABLE "${table}" ALTER COLUMN id SET DEFAULT nextval('${table}_test_seq')`));
    }
    await migrateAuditDrafts(tx);
    await tx.insert(usersTable).values([{ id: "audit-manager", role: "admin" },
      { id: "consent-owner", role: "admin" }, { id: "audit-staff", role: "staff" }]);
    await tx.insert(kloesTable).values({ id: 1, domainId: 1, code: "S1", question: "Safety" });
    await tx.insert(kloeQuestionsTable).values({ id: 1, kloeId: 1, questionText: "Is evidence recorded?" });
    await tx.insert(evidenceTable).values({ id: 1, kloeId: 1, title: "Synthetic source", evidenceType: "Other" });
    await tx.insert(auditsTable).values({ id: 10, title: "Original inspection", auditDate: "2025-01-01" });
    const original = (await tx.select().from(auditsTable).where(eq(auditsTable.id, 10)))[0];
    await tx.insert(responsiveCareTable).values({ id: 1, seedKey: "demo", clientName: "Synthetic",
      requestIdentified: "DEMO MUST NOT BE EVIDENCE", raisedBy: "test", triggerType: "test",
      actionTaken: "demo", differenceMade: "demo" });
    const methods = [
      mock.method(db, "select", tx.select.bind(tx)), mock.method(db, "insert", tx.insert.bind(tx)),
      mock.method(db, "update", tx.update.bind(tx)), mock.method(db, "delete", tx.delete.bind(tx)),
      mock.method(db, "transaction", tx.transaction.bind(tx) as typeof db.transaction),
    ];
    const server = await listen();
    const call = (method: string, path = "/audit-drafts", body?: unknown, actor = "audit-manager") =>
      request(server, method, path, "admin", body, actor);
    const workspace = async () => {
      const r = await call("GET"); assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body as Workspace;
    };
    let completion = 0;
    const ready = async () => {
      const snapshot = await serviceSnapshot(tx);
      const value = { enabled: 1, consentVersion: SERVICE_CONSENT_VERSION, acknowledgedBy: "consent-owner",
        acknowledgedAt: new Date("2026-01-01"), status: "ready", fingerprint: snapshot.fingerprint,
        completedAt: new Date(1_800_000_000_000 + completion++ * 1000), included: snapshot.inventory,
        findings: [{ type: "missing_evidence" as const, summary: "Check the source; absence is not proof of non-delivery.",
          sourceRefs: ["evidence:1"], kloeQuestionId: 1 },
        { type: "supported" as const, summary: "A source entry exists; this does not verify care.", sourceRefs: ["evidence:1"], kloeQuestionId: 1 }] };
      // Temp copy has no unique constraints copied; maintain singleton explicitly.
      await tx.delete(serviceReviewsTable);
      await tx.insert(serviceReviewsTable).values({ id: 1, ...value });
      return snapshot;
    };
    try {
      assert.equal((await call("GET", "/audit-drafts", undefined, "audit-staff")).status, 403);
      assert.equal((await workspace()).drafts.length, 0);
      const enabled = await call("PUT", "/audit-drafts", { enabled: true, version: 0 });
      assert.equal(enabled.status, 200);
      assert.equal((enabled.body as Workspace).drafts.length, 0, "no output without ready consented review");
      const snapshot = await ready();
      assert.ok(!snapshot.inventory.some(s => s.ref === "responsive:1"));
      assert.ok(!snapshot.batches.some(b => b.text.includes("DEMO MUST NOT BE EVIDENCE")));
      const first = await workspace();
      assert.equal(first.drafts.length, 1);
      assert.equal((await workspace()).drafts.length, 1, "generation deduplicates");
      let draft = first.drafts[0];
      assert.match(draft.title, /1 missing-evidence suggestion/);
      assert.match(draft.notes, /Check the source; absence is not proof of non-delivery\./);
      assert.match(draft.notes, /A source entry exists; this does not verify care\./);
      assert.match(draft.notes, /unverified/);
      const edits = { revision: draft.revision, title: "Manager edited evidence review", notes: "Manager review note",
        findings: draft.findings.map((f, i) => ({ key: f.key, title: "Investigate source", detail: "Manager interpretation", selected: i === 0 })) };
      const saved = await call("PATCH", `/audit-drafts/${draft.id}`, edits);
      assert.equal(saved.status, 200);
      draft = saved.body as Draft;
      assert.equal((await call("PATCH", `/audit-drafts/${draft.id}`, edits)).status, 200, "lost save response retry");
      assert.equal((await call("PATCH", `/audit-drafts/${draft.id}`, { ...edits, title: "Stale change" })).status, 409);
      assert.equal(draft.findings[0].originalSummary, "Check the source; absence is not proof of non-delivery.");
      assert.deepEqual(draft.findings[0].sources, snapshot.inventory.filter(s => s.ref === "evidence:1"));
      const approval = { decision: "approve", revision: draft.revision };
      const approved = await call("POST", `/audit-drafts/${draft.id}`, approval);
      assert.equal(approved.status, 200, JSON.stringify(approved.body));
      const auditId = (approved.body as Draft).auditId!;
      assert.equal(((await call("POST", `/audit-drafts/${draft.id}`, approval)).body as Draft).auditId, auditId);
      assert.equal((await call("POST", `/audit-drafts/${draft.id}`, { decision: "reject", revision: draft.revision })).status, 409);
      const audit = (await tx.select().from(auditsTable).where(eq(auditsTable.id, auditId)))[0];
      assert.equal(audit.recordKind, "ai_evidence_review");
      for (const key of ["auditDate", "overallRating", "conductedBy", "inspectionType"] as const) assert.equal(audit[key], null);
      const findings = await tx.select().from(auditFindingsTable);
      assert.equal(findings.length, 1);
      assert.equal(findings[0].aiSuggestion, true);
      assert.equal(findings[0].findingType, "observation");
      assert.deepEqual(findings[0].sourceCitations, draft.findings[0].sources);
      assert.equal((await tx.select().from(actionsTable)).length, 0);
      const noRating = await call("PATCH", `/audits/${auditId}`, {
        updatedAt: audit.updatedAt.toISOString(), overallRating: "Good" });
      assert.equal(noRating.status, 400);
      const follow = await call("POST", `/audits/${auditId}/findings/${findings[0].id}`,
        { title: "Manually investigate", assignee: "Manager", dueDate: "2027-01-01" });
      assert.equal(follow.status, 201);
      const staffActions = await call("GET", "/actions", undefined, "audit-staff");
      assert.equal(staffActions.status, 403, "private follow-up details are not disclosed to staff");
      assert.equal((await call("PATCH", `/actions/${(follow.body as { id: number }).id}`, { title: "Staff edit" }, "audit-staff")).status, 403);
      assert.equal((await call("GET", "/dashboard/summary", undefined, "audit-staff")).status, 403);
      const after = await serviceSnapshot(tx);
      assert.equal(after.fingerprint, snapshot.fingerprint, "generated audits, findings and linked actions are not independent evidence");
      assert.deepEqual((await tx.select().from(auditsTable).where(eq(auditsTable.id, 10)))[0], original);

      await ready();
      const rejectDraft = (await workspace()).drafts.at(-1)!;
      const reject = { decision: "reject", revision: rejectDraft.revision };
      assert.equal((await call("POST", `/audit-drafts/${rejectDraft.id}`, reject)).status, 200);
      assert.equal((await call("POST", `/audit-drafts/${rejectDraft.id}`, reject)).status, 200);
      assert.equal((await workspace()).drafts.length, 2);
      assert.equal((await tx.select().from(auditsTable)).length, 2);
      assert.equal((await call("POST", `/audit-drafts/${rejectDraft.id}`, { ...reject, decision: "approve" })).status, 409);

      assert.equal((await call("PUT", "/audit-drafts", { enabled: false, version: 1 })).status, 200);
      await ready();
      assert.equal((await workspace()).drafts.length, 2, "opt-out prevents automatic drafting even with a ready review");
      assert.equal((await call("PUT", "/audit-drafts", { enabled: true, version: 2 })).status, 200);
      await ready();
      const atomicDraft = (await workspace()).drafts.at(-1)!;
      await tx.execute(sql`CREATE FUNCTION pg_temp.fail_audit_finding() RETURNS trigger LANGUAGE plpgsql AS
        'BEGIN RAISE EXCEPTION ''Synthetic finding insertion failure''; END'`);
      await tx.execute(sql`CREATE TRIGGER fail_audit_finding BEFORE INSERT ON audit_findings
        FOR EACH ROW EXECUTE FUNCTION pg_temp.fail_audit_finding()`);
      assert.equal((await call("POST", `/audit-drafts/${atomicDraft.id}`, { decision: "approve", revision: 0 })).status, 500);
      assert.equal((await tx.select().from(auditsTable)).length, 2, "failed findings insertion rolls back the audit");
      assert.equal((await workspace()).drafts.at(-1)!.status, "draft");
      await tx.execute(sql`DROP TRIGGER fail_audit_finding ON audit_findings`);
      assert.equal((await call("PUT", "/audit-drafts", { enabled: false, version: 3 })).status, 200);
      const manualApproval = await call("POST", `/audit-drafts/${atomicDraft.id}`, { decision: "approve", revision: 0 });
      assert.equal(manualApproval.status, 200, "disabling automatic generation does not revoke approval of an existing current consented draft");
      const generatedAudit = await call("GET", `/audits/${(manualApproval.body as Draft).auditId}`);
      assert.equal(generatedAudit.status, 200);
      assert.equal((generatedAudit.body as { notes: string }).notes, atomicDraft.notes);
      assert.match((generatedAudit.body as { notes: string }).notes, /Check the source; absence is not proof of non-delivery\./);
      assert.match((generatedAudit.body as { notes: string }).notes, /A source entry exists; this does not verify care\./);
      assert.equal((await call("PUT", "/audit-drafts", { enabled: true, version: 4 })).status, 200);

      await ready();
      const stale = (await workspace()).drafts.at(-1)!;
      await tx.update(evidenceTable).set({ description: "Changed after generation" }).where(eq(evidenceTable.id, 1));
      assert.equal((await call("POST", `/audit-drafts/${stale.id}`, { decision: "approve", revision: stale.revision })).status, 409);
      assert.equal((await workspace()).eligible, false);
      await ready();
      const current = (await workspace()).drafts.at(-1)!;
      await tx.update(serviceReviewsTable).set({ enabled: 0 });
      assert.equal((await call("POST", `/audit-drafts/${current.id}`, { decision: "approve", revision: 0 })).status, 409);
      await tx.update(serviceReviewsTable).set({ enabled: 1 });
      await tx.update(usersTable).set({ role: "staff" }).where(eq(usersTable.id, "consent-owner"));
      assert.equal((await call("POST", `/audit-drafts/${current.id}`, { decision: "approve", revision: 0 })).status, 409);
      await tx.update(usersTable).set({ role: "staff" }).where(eq(usersTable.id, "audit-manager"));
      assert.equal((await call("POST", `/audit-drafts/${current.id}`, { decision: "approve", revision: 0 })).status, 403);
      assert.equal((await call("GET", `/audits/${auditId}`, undefined, "audit-staff")).status, 403);
    } finally {
      await close(server); methods.reverse().forEach(m => m.mock.restore());
      await tx.execute(sql`DROP TABLE audit_drafts, audit_draft_settings`);
    }
  });
});