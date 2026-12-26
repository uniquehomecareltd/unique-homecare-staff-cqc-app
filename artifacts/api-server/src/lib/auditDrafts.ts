import { createHash } from "node:crypto";
import { asc, eq, sql } from "drizzle-orm";
import { db, usersTable, serviceReviewsTable, auditDraftSettingsTable, auditDraftsTable,
  auditsTable, auditFindingsTable, kloeQuestionsTable, type AuditDraftFinding } from "@workspace/db";
import { serviceSnapshot, SERVICE_CONSENT_VERSION } from "./serviceReview";

export class AuditDraftError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
const digest = (v: unknown) => createHash("sha256").update(JSON.stringify(v)).digest("hex");
export function auditReviewNarrative(review: Pick<typeof serviceReviewsTable.$inferSelect, "findings" | "completedAt">) {
  const labels = { missing_evidence: "missing-evidence", possible_discrepancy: "possible-discrepancy",
    supported: "supported-evidence" } as const;
  const counts = Object.entries(labels).map(([type, label]) => {
    const count = review.findings.filter(f => f.type === type).length;
    return count ? `${count} ${label} suggestion${count === 1 ? "" : "s"}` : null;
  }).filter(Boolean);
  const title = `AI evidence review — ${counts.join(" · ") || "no source-cited suggestions"}`;
  // All summaries are reused verbatim, including suggestions without a KLOE
  // mapping. Full citations and original findings remain in their existing
  // lineage fields. Keep content first so Audit Log cards show useful summaries.
  const notes = [
    "Service-review suggestions (unverified):",
    review.findings.length ? review.findings.map((f, i) => `${i + 1}. ${f.summary}`).join("\n") :
      "The completed review returned no source-cited suggestions; this does not establish compliance.",
    `\nScope: included sources from the service review completed ${review.completedAt!.toISOString()}; exclusions are listed separately. ` +
      "Not an inspection, CQC rating or verified care outcome. Missing evidence does not prove non-delivery. " +
      "Manager verification is required; no actions are assigned or completed.",
  ].join("\n");
  // Valid provider output is bounded to 15 summaries of 500 characters and
  // fits here in full. Fail explicitly for oversized legacy/malformed output,
  // rather than silently dropping or truncating any finding.
  if (title.length > 200 || notes.length > 8000)
    throw new AuditDraftError(422, "The complete review summary exceeds the audit draft limits. No findings were truncated; complete a new bounded Service Review.");
  return { title, notes };
}
export const auditDraftView = (row: typeof auditDraftsTable.$inferSelect) => ({
  id: row.id, status: row.status, revision: row.revision, title: row.title, notes: row.notes,
  findings: row.findings, provenance: row.provenance, auditId: row.auditId,
  createdAt: row.createdAt.toISOString(),
});

// All source reads use this connection, not an unrelated pool snapshot. SHARE
// table locks also protect absent/new rows (phantoms), scans and source updates
// until approval commits. The advisory lock serializes only this workflow.
// No provider calls are made. External object generations are verified by the
// existing scan gate; metadata checks cannot lock a remote object against writes.
export async function auditDraftTransaction<T>(actorId: string,
  work: (tx: Transaction, managers: Set<string>) => Promise<T>): Promise<T> {
  return db.transaction(async tx => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('audit_draft_workflow'))`);
    const users = await tx.select({ id: usersTable.id, role: usersTable.role }).from(usersTable)
      .orderBy(asc(usersTable.id)).for("share");
    const managers = new Set(users.filter(u => u.role === "admin").map(u => u.id));
    if (!managers.has(actorId)) throw new AuditDraftError(403, "Manager access required.");
    await tx.execute(sql`LOCK TABLE service_reviews IN SHARE ROW EXCLUSIVE MODE`);
    await tx.execute(sql`LOCK TABLE kloes, kloe_questions, questionnaires, questionnaire_answers,
      questionnaire_evidence_files, evidence, actions, improvements, documents,
      client_source_documents, feedback_records, monthly_audits, monthly_audit_checks,
      visit_spot_checks, family_surveys, responsive_care, care_client_plans, domains,
      audits, audit_findings, feedback_actions, monthly_audit_actions,
      visit_spot_check_actions, staff_surveys, service_file_scans IN SHARE MODE`);
    return work(tx, managers);
  });
}

export async function eligibleAuditReview(tx: Transaction, managers: Set<string>) {
  const [review] = await tx.select().from(serviceReviewsTable).where(eq(serviceReviewsTable.id, 1));
  const unavailable = (message: string) => ({ review, key: null, snapshot: null, message });
  if (!review?.enabled || review.consentVersion !== SERVICE_CONSENT_VERSION ||
      !review.acknowledgedBy || !managers.has(review.acknowledgedBy))
    return unavailable("A current manager-consented whole-service review is required. Open Service Review to enable or renew consent.");
  if (review.status !== "ready" || !review.completedAt || !review.fingerprint)
    return unavailable(`Service Review is ${review.status}. Complete it before an audit draft can be generated; no partial output is used.`);
  const snapshot = await serviceSnapshot(tx);
  if (snapshot.error || snapshot.fingerprint !== review.fingerprint)
    return unavailable("Service evidence has changed or is unavailable. Complete a fresh Service Review before generating or approving a draft.");
  if (!review.included.length || review.included.length !== snapshot.inventory.length ||
      !review.included.every(s => snapshot.inventory.some(c => c.ref === s.ref && c.hash === s.hash)) ||
      !review.findings.every(f => f.sourceRefs.length &&
        f.sourceRefs.every(ref => review.included.some(s => s.ref === ref))))
    return unavailable("The review has incomplete source lineage. Complete a new Service Review.");
  return { review, snapshot, key: digest([review.fingerprint, review.completedAt.toISOString(),
    review.findings, review.included, review.acknowledgedBy, review.acknowledgedAt]),
    message: "Current completed Service Review available. Drafts reuse its suggestions without another external AI request." };
}

export async function auditDraftWorkspace(tx: Transaction, managers: Set<string>) {
  const eligible = await eligibleAuditReview(tx, managers);
  const [settings] = await tx.select().from(auditDraftSettingsTable).where(eq(auditDraftSettingsTable.id, 1));
  const enabled = !!settings?.enabled && !!settings.acknowledgedBy && managers.has(settings.acknowledgedBy);
  const { review, snapshot, key } = eligible;
  if (enabled && review && snapshot && key) {
    const questions = await tx.select().from(kloeQuestionsTable);
    const findings: AuditDraftFinding[] = [];
    const exclusions = [...snapshot.excluded];
    review.findings.forEach((f, index) => {
      if (f.type === "strength_toward_outstanding" || f.type === "open_action") {
        exclusions.push({ label: `Review suggestion ${index + 1}`,
          reason: "This finding is a strength or an existing open action, not a new audit gap." });
        return;
      }
      const q = questions.find(q => q.id === f.kloeQuestionId);
      if (!q) {
        exclusions.push({ label: `Review suggestion ${index + 1}`,
          reason: "No specific KLOE question link; not converted into a KLOE finding." });
        return;
      }
      findings.push({ key: digest([index, f]), kloeId: q.kloeId, selected: true,
        suggestionType: f.type, originalSummary: f.summary,
        title: `${f.type.replaceAll("_", " ")} · question ${q.id}`,
        detail: f.summary, sources: f.sourceRefs.map(ref => review.included.find(s => s.ref === ref)!) });
    });
    await tx.insert(auditDraftsTable).values({ reviewKey: key, ...auditReviewNarrative(review),
      findings, provenance: { reviewKey: key, fingerprint: review.fingerprint!,
        reviewedAt: review.completedAt!.toISOString(), sources: review.included, exclusions },
    }).onConflictDoNothing({ target: auditDraftsTable.reviewKey });
  }
  return { enabled, settingsVersion: settings?.version ?? 0, eligible: !!key,
    reviewStatus: review?.status ?? "off", message: eligible.message, currentReviewKey: key,
    drafts: (await tx.select().from(auditDraftsTable).orderBy(auditDraftsTable.id)).map(auditDraftView) };
}

export async function decideAuditDraft(tx: Transaction, managers: Set<string>, actorId: string,
  id: number, decision: "approve" | "reject", revision: number) {
  const [draft] = await tx.select().from(auditDraftsTable).where(eq(auditDraftsTable.id, id)).for("update");
  if (!draft) throw new AuditDraftError(404, "Draft not found.");
  const target = decision === "approve" ? "approved" : "rejected";
  // Replaying the same decision is safe after a lost response. An opposite
  // decision never reverses a committed approval/rejection.
  if (draft.status === target) return auditDraftView(draft);
  if (draft.status !== "draft" || draft.revision !== revision)
    throw new AuditDraftError(409, "Draft changed or was already decided. Refresh before continuing.");
  let auditId: number | null = null;
  if (decision === "approve") {
    const current = await eligibleAuditReview(tx, managers);
    if (!current.key || current.key !== draft.reviewKey)
      throw new AuditDraftError(409, current.key ? "Draft is from an older review. Use the current draft." : current.message);
    const [audit] = await tx.insert(auditsTable).values({
      title: draft.title, notes: draft.notes, recordKind: "ai_evidence_review",
      auditDate: null, conductedBy: null, inspectionType: null, overallRating: null,
      provenance: draft.provenance,
    }).returning();
    auditId = audit.id;
    const findings = draft.findings.filter(f => f.selected);
    if (findings.length) await tx.insert(auditFindingsTable).values(findings.map(f => ({
      auditId: audit.id, kloeId: f.kloeId, title: f.title, detail: f.detail,
      findingType: "observation", aiSuggestion: true, sourceCitations: f.sources,
    })));
  }
  const [updated] = await tx.update(auditDraftsTable).set({ status: target, auditId,
    revision: draft.revision + 1, decidedBy: actorId, decidedAt: new Date() })
    .where(eq(auditDraftsTable.id, id)).returning();
  return auditDraftView(updated);
}