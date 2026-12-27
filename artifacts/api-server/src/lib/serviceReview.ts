import { createHash } from "node:crypto";
import { inArray } from "drizzle-orm";
import { db as database, kloesTable, kloeQuestionsTable, questionnairesTable,
  questionnaireAnswersTable, questionnaireEvidenceFilesTable, evidenceTable, actionsTable,
  improvementsTable, documentsTable, clientSourceDocumentsTable, feedbackRecordsTable,
  monthlyAuditsTable, monthlyAuditChecksTable, visitSpotChecksTable, familySurveysTable,
  responsiveCareTable, clientPlansTable, clientProfilesTable, clientProfileSharesTable,
  staffSurveyAnswersTable } from "@workspace/db";
import { domainsTable, auditsTable, auditFindingsTable, feedbackActionsTable, monthlyAuditActionsTable,
  visitSpotCheckActionsTable, staffSurveysTable, managerDataReviewsTable } from "@workspace/db";
import { buildDecisionSets } from "./dataReview";
import { extractionInstruction, findingMessages, promptSize, SERVICE_MAX_BATCHES, SERVICE_PASS_CHARS,
  SERVICE_SYNTHESIS_CHARS, synthesisInstruction } from "./serviceReviewModel";
import { serviceFileStatus } from "./serviceFileScanning";
export { advanceServiceReview } from "./serviceReviewAdvance";

export const SERVICE_CONSENT_VERSION = 2;
type Entry = { ref: string; hash: string; label: string; href: string; text: string };
const hash = (text: string) => createHash("sha256").update(text).digest("hex");
const entry = (ref: string, label: string, href: string, data: unknown): Entry => {
  const text = JSON.stringify({ ref, data });
  return { ref, label, href, text, hash: hash(text) };
};

const SNAPSHOT_QUERY_CONCURRENCY = 4;
const SNAPSHOT_TRANSIENT_BACKOFF_MS = [250, 750] as const;

const TRANSIENT_DB_ERROR_PATTERNS = [
  "authentication timed out",
  "timeout",
  "connection terminated",
  "econnreset",
  "etimedout",
] as const;

export function isTransientDbError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as { message?: unknown; code?: unknown; cause?: { message?: unknown; code?: unknown } };
  const haystack = [e.message, e.code, e.cause?.message, e.cause?.code]
    .filter((v): v is string => typeof v === "string")
    .join(" ")
    .toLowerCase();
  return TRANSIENT_DB_ERROR_PATTERNS.some((pattern) => haystack.includes(pattern));
}

export async function withTransientDbRetry<T>(
  fn: () => Promise<T>,
  backoffMs: readonly number[] = SNAPSHOT_TRANSIENT_BACKOFF_MS,
): Promise<T> {
  const maxAttempts = backoffMs.length + 1;
  let lastErr: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (attempt >= maxAttempts || !isTransientDbError(err)) throw err;
      const delay = backoffMs[attempt - 1] ?? 0;
      if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
  throw lastErr;
}

export async function runWithConcurrencyLimit<T extends readonly (() => Promise<unknown>)[]>(
  tasks: T,
  limit = SNAPSHOT_QUERY_CONCURRENCY,
): Promise<{ [K in keyof T]: Awaited<ReturnType<T[K]>> }> {
  const results = new Array<unknown>(tasks.length);
  let nextIndex = 0;
  const workerCount = Math.max(1, Math.min(limit, tasks.length));
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (true) {
        const index = nextIndex++;
        if (index >= tasks.length) return;
        results[index] = await tasks[index]();
      }
    }),
  );
  return results as { [K in keyof T]: Awaited<ReturnType<T[K]>> };
}

// Only allowlisted fields are sent. Files without a trusted clean scan are
// inventoried but never read or sent, even if previously extracted by another path.
export async function serviceSnapshot(db: Pick<typeof database, "select"> = database) {
  const [kloes, questions, questionnaires, answers, attachments, evidence, actions,
    improvements, documents, clientDocuments, feedback, audits, checks, spots, families, responsive, plans,
    domains, auditLog, auditFindings, feedbackActions, auditActions, spotActions, staffSurveys,
    profiles, profileShares, dataReviews] = await runWithConcurrencyLimit([
    () => withTransientDbRetry(() => db.select().from(kloesTable).orderBy(kloesTable.id)),
    () => withTransientDbRetry(() => db.select().from(kloeQuestionsTable).orderBy(kloeQuestionsTable.id)),
    () => withTransientDbRetry(() => db.select().from(questionnairesTable).orderBy(questionnairesTable.id)),
    () => withTransientDbRetry(() => db.select().from(questionnaireAnswersTable).orderBy(questionnaireAnswersTable.id)),
    () => withTransientDbRetry(() => db.select().from(questionnaireEvidenceFilesTable).orderBy(questionnaireEvidenceFilesTable.id)),
    () => withTransientDbRetry(() => db.select().from(evidenceTable).orderBy(evidenceTable.id)),
    () => withTransientDbRetry(() => db.select().from(actionsTable).orderBy(actionsTable.id)),
    () => withTransientDbRetry(() => db.select().from(improvementsTable).orderBy(improvementsTable.id)),
    () => withTransientDbRetry(() => db.select().from(documentsTable).orderBy(documentsTable.id)),
    () => withTransientDbRetry(() => db.select().from(clientSourceDocumentsTable).orderBy(clientSourceDocumentsTable.id)),
    () => withTransientDbRetry(() => db.select().from(feedbackRecordsTable).orderBy(feedbackRecordsTable.id)),
    () => withTransientDbRetry(() => db.select().from(monthlyAuditsTable).orderBy(monthlyAuditsTable.id)),
    () => withTransientDbRetry(() => db.select().from(monthlyAuditChecksTable).orderBy(monthlyAuditChecksTable.id)),
    () => withTransientDbRetry(() => db.select().from(visitSpotChecksTable).orderBy(visitSpotChecksTable.id)),
    () => withTransientDbRetry(() => db.select().from(familySurveysTable).orderBy(familySurveysTable.id)),
    () => withTransientDbRetry(() => db.select().from(responsiveCareTable).orderBy(responsiveCareTable.id)),
    () => withTransientDbRetry(() => db.select().from(clientPlansTable).orderBy(clientPlansTable.id)),
    () => withTransientDbRetry(() => db.select().from(domainsTable).orderBy(domainsTable.id)),
    () => withTransientDbRetry(() => db.select().from(auditsTable).orderBy(auditsTable.id)),
    () => withTransientDbRetry(() => db.select().from(auditFindingsTable).orderBy(auditFindingsTable.id)),
    () => withTransientDbRetry(() => db.select().from(feedbackActionsTable).orderBy(feedbackActionsTable.id)),
    () => withTransientDbRetry(() => db.select().from(monthlyAuditActionsTable).orderBy(monthlyAuditActionsTable.id)),
    () => withTransientDbRetry(() => db.select().from(visitSpotCheckActionsTable).orderBy(visitSpotCheckActionsTable.id)),
    () => withTransientDbRetry(() => db.select({ id: staffSurveysTable.id, surveyType: staffSurveysTable.surveyType, status: staffSurveysTable.status })
      .from(staffSurveysTable).orderBy(staffSurveysTable.id)),
    () => withTransientDbRetry(() => db.select({ id: clientProfilesTable.id, status: clientProfilesTable.status,
      sections: clientProfilesTable.sections, version: clientProfilesTable.version })
      .from(clientProfilesTable).orderBy(clientProfilesTable.id)),
    () => withTransientDbRetry(() => db.select({ profileId: clientProfileSharesTable.profileId, careClientId: clientProfileSharesTable.careClientId })
      .from(clientProfileSharesTable)),
    () => withTransientDbRetry(() => db.select().from(managerDataReviewsTable)),
  ] as const, SNAPSHOT_QUERY_CONCURRENCY);
  const decisions = buildDecisionSets(dataReviews);
  const included: Entry[] = [];
  const excluded: { label: string; reason: string }[] = [
    { label: "AI evidence-review audit records, their findings and linked actions",
      reason: "Derived review content is not independent evidence; excluded to prevent a feedback loop." },
    { label: "Unconfirmed responsive-care demonstration rows & archived records",
      reason: "Rows marked with a seedKey are excluded unless confirmed as real in Data Review; records archived in Data Review are excluded." },
  ];
  const derivedAudits = new Set(auditLog.filter(a => a.recordKind === "ai_evidence_review" || decisions.archived.audit.has(a.id)).map(a => a.id));
  const derivedFindings = new Set(auditFindings.filter(f => f.aiSuggestion || derivedAudits.has(f.auditId)).map(f => f.id));
  for (const d of domains) included.push(entry(`domain:${d.id}`, `CQC domain ${d.name}`, "/kloes",
    { name: d.name, rating: d.rating, updatedAt: d.updatedAt }));
  for (const k of kloes) included.push(entry(`kloe-area:${k.id}`, `${k.code} · ${k.question}`, `/kloes/${k.id}`,
    { code: k.code, question: k.question, rating: k.rating, notes: k.notes, updatedAt: k.updatedAt }));
  for (const q of questions) included.push(entry(`kloe:${q.id}`, `KLOE question ${q.id}`, `/kloes/${q.kloeId}`,
    { kloeId: q.kloeId, question: q.questionText, help: q.helpText }));
  for (const q of questionnaires) included.push(entry(`assessment:${q.id}`, `CQC self-assessment ${q.id}`, `/questionnaires/${q.id}`,
    { kloeId: q.kloeId, status: q.status, notes: q.notes, rating: q.overallRating, reviewPeriod: q.reviewPeriod, updatedAt: q.updatedAt }));
  for (const a of answers) included.push(entry(`answer:${a.id}`, `Assessment answer ${a.id}`, `/questionnaires/${a.questionnaireId}`,
    { questionnaireId: a.questionnaireId, questionId: a.questionId, response: a.response,
      evidenceNotes: a.evidenceNotes, actionsRequired: a.actionsRequired, updatedAt: a.updatedAt }));
  for (const e of evidence.filter(e => !decisions.archived.evidence.has(e.id))) included.push(entry(`evidence:${e.id}`, e.title, `/evidence`,
    { kloeId: e.kloeId, title: e.title, description: e.description, type: e.evidenceType, updatedAt: e.updatedAt }));
  for (const a of actions.filter(a => !decisions.archived.action.has(a.id) && (!a.auditFindingId || !derivedFindings.has(a.auditFindingId)))) included.push(entry(`action:${a.id}`, a.title, "/actions",
    { kloeId: a.kloeId, title: a.title, description: a.description, priority: a.priority,
      status: a.status, dueDate: a.dueDate, completedAt: a.completedAt, updatedAt: a.updatedAt }));
  for (const i of improvements) included.push(entry(`improvement:${i.id}`, i.title, "/improvements",
    { kloeId: i.kloeId, title: i.title, source: i.source, learning: i.learning, actionTaken: i.actionTaken,
      impact: i.impact, impactMeasure: i.impactMeasure, reviewResult: i.reviewResult, status: i.status, updatedAt: i.updatedAt }));
  for (const f of feedback) included.push(entry(`feedback:${f.id}`, f.title, "/feedback",
    { type: f.type, date: f.feedbackDate, title: f.title, category: f.category, details: f.details,
      responseNotes: f.responseNotes, outcome: f.outcome, status: f.status, updatedAt: f.updatedAt }));
  for (const a of feedbackActions) included.push(entry(`feedback-action:${a.id}`, a.title, "/feedback",
    { feedbackId: a.feedbackId, title: a.title, dueDate: a.dueDate, status: a.status,
      completionNotes: a.completionNotes, completedAt: a.completedAt, updatedAt: a.updatedAt }));
  for (const a of auditLog.filter(a => !derivedAudits.has(a.id))) included.push(entry(`audit-log:${a.id}`, a.title, `/audits?inspection=${a.id}`,
    { title: a.title, auditDate: a.auditDate, inspectionType: a.inspectionType,
      reportDocumentId: a.reportDocumentId, overallRating: a.overallRating,
      notes: a.notes, updatedAt: a.updatedAt }));
  for (const f of auditFindings.filter(f => !derivedFindings.has(f.id))) included.push(entry(`audit-finding:${f.id}`, f.title,
    `/audits?inspection=${f.auditId}`, { auditId: f.auditId, kloeId: f.kloeId,
      title: f.title, detail: f.detail, findingType: f.findingType, documentId: f.documentId,
      evidenceId: f.evidenceId, updatedAt: f.updatedAt }));
  for (const a of audits) included.push(entry(`audit:${a.id}`, `Monthly audit ${a.id}`, "/monthly-audits",
    { month: a.month, status: a.status, notes: a.notes, updatedAt: a.updatedAt }));
  for (const c of checks) included.push(entry(`audit-check:${c.id}`, `Audit ${c.auditId}: ${c.label}`, "/monthly-audits",
    { auditId: c.auditId, section: c.section, label: c.label, status: c.status, notes: c.notes, updatedAt: c.updatedAt }));
  for (const a of auditActions) included.push(entry(`audit-action:${a.id}`, a.title, "/monthly-audits",
    { auditId: a.auditId, checkId: a.checkId, title: a.title, deadline: a.deadline,
      completed: a.completed, notes: a.notes, updatedAt: a.updatedAt }));
  for (const s of spots) included.push(entry(`spot:${s.id}`, `Visit spot check ${s.id}`, "/visit-spot-checks",
    { date: s.visitDate, status: s.status, observations: s.observations, strengths: s.strengths,
      feedback: s.feedback, consentResponse: s.consentResponse, consentNotes: s.consentNotes,
      trainingAssessment: s.trainingAssessment, trainingNeeds: s.trainingNeeds, updatedAt: s.updatedAt }));
  for (const a of spotActions) included.push(entry(`spot-action:${a.id}`, a.title, "/visit-spot-checks",
    { checkId: a.checkId, observationKey: a.observationKey, title: a.title,
      dueDate: a.dueDate, completed: a.completed, completionNotes: a.completionNotes, updatedAt: a.updatedAt }));
  excluded.push({ label: "Staff development records",
    reason: "Individual records and free text are excluded. Only completed, non-health group aggregates with at least five surveys are eligible." });
  const eligibleStaffTypes = new Set(["supervision", "appraisal", "management"]);
  const staffSectionAllowlist: Record<string, Set<string>> = {
    supervision: new Set(["safe", "effective", "caring", "responsive", "well_led"]),
    appraisal: new Set(["safe", "effective", "caring", "responsive", "well_led"]),
    management: new Set(["mgmt_leadership", "mgmt_governance", "mgmt_people",
      "mgmt_communication", "mgmt_improvement"]),
  };
  const eligibleSurveys = staffSurveys.filter(s => s.status === "complete" && eligibleStaffTypes.has(s.surveyType));
  const surveyTypeById = new Map(eligibleSurveys.map(s => [s.id, s.surveyType]));
  const staffAnswers = eligibleSurveys.length ? await db.select({
    surveyId: staffSurveyAnswersTable.surveyId, section: staffSurveyAnswersTable.section,
    rating: staffSurveyAnswersTable.rating,
  }).from(staffSurveyAnswersTable)
    .where(inArray(staffSurveyAnswersTable.surveyId, eligibleSurveys.map(s => s.id))) : [];
  const staffGroups = new Map<string, { surveyType: string; section: string; surveyIds: Set<number>;
    responseCount: number; ratingSum: number }>();
  for (const answer of staffAnswers) {
    const surveyType = surveyTypeById.get(answer.surveyId);
    if (!surveyType || !staffSectionAllowlist[surveyType]?.has(answer.section) ||
        answer.rating === null || answer.rating < 1 || answer.rating > 5) continue;
    const key = `${surveyType}:${answer.section}`;
    const group = staffGroups.get(key) ?? { surveyType, section: answer.section,
      surveyIds: new Set<number>(), responseCount: 0, ratingSum: 0 };
    group.surveyIds.add(answer.surveyId);
    group.responseCount++;
    group.ratingSum += answer.rating;
    staffGroups.set(key, group);
  }
  const staffAggregates = [...staffGroups.values()]
    .filter(g => g.surveyIds.size >= 5 && g.responseCount >= 5)
    .map(({ surveyType, section, surveyIds, responseCount, ratingSum }) => ({
      surveyType, section, surveyCount: surveyIds.size, responseCount,
      averageRating: Math.round((ratingSum / responseCount) * 10) / 10,
    }));
  if (staffAggregates.length) included.push(entry("staff-development:aggregate",
    "Staff development aggregate", "/staff-surveys",
    { groups: staffAggregates, privacy: "Aggregated ratings only; no identities, individual answers or free text." }));

  const reviewedProfiles = new Map(profiles.filter(p => p.status === "reviewed").map(p => [p.id, p]));
  const reviewedCareClients = new Set(profileShares.filter(s => reviewedProfiles.has(s.profileId)).map(s => s.careClientId));
  for (const [index, p] of [...reviewedProfiles.values()].entries()) {
    const sections = {
      aboutMe: p.sections.aboutMe,
      carePlan: p.sections.carePlan,
      dailyRoutines: p.sections.dailyRoutines,
    };
    if (Object.values(sections).some(text => text.trim())) included.push(entry(
      `client-profile:${p.id}`, `Manager-reviewed client profile ${index + 1}`, `/client-profiles/${p.id}`,
      { sections, version: p.version, meaning: "Current reviewed profile; intended support is not proof of care delivered." }));
  }
  for (const f of families) {
    if (f.status !== "submitted") {
      excluded.push({ label: `Family survey ${f.id}`, reason: "Not submitted; no response was processed." });
      continue;
    }
    included.push(entry(`family:${f.id}`, `Family survey ${f.id}`, "/family-surveys",
      { punctualityRating: f.punctualityRating, punctualityNotes: f.punctualityNotes,
        kindnessRating: f.kindnessRating, kindnessNotes: f.kindnessNotes,
        professionalismRating: f.professionalismRating, professionalismNotes: f.professionalismNotes,
        communicationRating: f.communicationRating, communicationNotes: f.communicationNotes,
        careQualityRating: f.careQualityRating, careQualityNotes: f.careQualityNotes,
        respectedRating: f.respectedRating, respectedNotes: f.respectedNotes,
        overallRating: f.overallRating, additionalComments: f.additionalComments,
        wouldRecommend: f.wouldRecommend, submittedAt: f.submittedAt, updatedAt: f.updatedAt }));
  }
  for (const r of responsive.filter(r => !decisions.archived.responsive_care.has(r.id) && !decisions.misfiledHr.responsive_care.has(r.id) && (r.seedKey === null || decisions.confirmedReal.responsive_care.has(r.id)))) included.push(entry(`responsive:${r.id}`, `Responsive-care record ${r.id}`, "/responsive-care",
    { request: r.requestIdentified, date: r.identifiedDate, trigger: r.triggerType, status: r.status,
      action: r.actionTaken, implementedDate: r.implementedDate, difference: r.differenceMade,
      outcomeDirection: r.outcomeDirection, impactAreas: r.impactAreas, kloeId: r.kloeId, updatedAt: r.updatedAt }));
  for (const d of documents) {
    const file = { ref: `document:${d.id}`, path: d.objectPath, name: d.fileName,
      mime: d.contentType, size: d.fileSize };
    const state = await serviceFileStatus(file, db);
    if (state.status !== "clean" || !state.text) {
      excluded.push({ ...(state.status === "unsupported" || state.status === "rejected" ? {} : { ref: file.ref }),
        label: `Document ${d.id}: ${d.fileName}`, reason: state.reason });
      continue;
    }
    included.push(entry(file.ref, `Document ${d.id}: ${d.fileName}`, `/documents`,
      { content: state.text, status: d.status, updatedAt: d.updatedAt }));
  }
  for (const d of attachments) {
    const file = { ref: `assessment-file:${d.id}`, path: d.objectPath, name: d.fileName,
      mime: d.fileType, size: d.fileSize };
    const state = await serviceFileStatus(file, db);
    if (state.status !== "clean" || !state.text) {
      excluded.push({ ...(state.status === "unsupported" || state.status === "rejected" ? {} : { ref: file.ref }),
        label: `Assessment attachment ${d.id}: ${d.fileName}`, reason: state.reason });
      continue;
    }
    included.push(entry(file.ref, `Assessment attachment ${d.id}: ${d.fileName}`,
      `/questionnaires/${d.questionnaireId}`, { content: state.text, questionId: d.questionId }));
  }
  for (const d of clientDocuments) {
    const profile = reviewedProfiles.get(d.clientId);
    if (!profile) {
      excluded.push({ label: `Client PDF ${d.id}: ${d.fileName}`,
        reason: "Parent profile is not currently manager-reviewed; document text was not sent." });
      continue;
    }
    if (d.scanStatus !== "clean" || d.extractionError || !d.extractedText) {
      excluded.push({ label: `Client PDF ${d.id}: ${d.fileName}`,
        reason: d.scanStatus !== "clean" ? `Scan ${d.scanStatus}; quarantined.` :
          d.extractionError || "No extracted text available." });
      continue;
    }
    included.push(entry(`client-document:${d.id}`, `Client PDF ${d.id}: ${d.fileName}`, "/client-profiles",
      { content: d.extractedText, uploadedAt: d.uploadedAt, scanStatus: d.scanStatus }));
  }
  const latestPlans = new Map<number, (typeof plans)[number]>();
  for (const p of plans.filter(p => reviewedCareClients.has(p.clientId)).sort((a, b) =>
    b.uploadedAt.getTime() - a.uploadedAt.getTime() || b.id - a.id)) {
    if (!latestPlans.has(p.clientId)) latestPlans.set(p.clientId, p);
  }
  for (const p of plans) {
    if (!reviewedCareClients.has(p.clientId)) {
      excluded.push({ label: `Care plan ${p.id}: ${p.fileName}`,
        reason: "No current manager-reviewed profile is explicitly linked to this care record; text was not sent." });
      continue;
    }
    if (latestPlans.get(p.clientId)?.id !== p.id) {
      excluded.push({ label: `Care plan ${p.id}: ${p.fileName}`,
        reason: "Superseded plan; only the latest plan for a linked reviewed profile is eligible." });
      continue;
    }
    if (p.malwareStatus !== "clean" || !p.extractedText) {
      excluded.push({ label: `Care plan ${p.id}: ${p.fileName}`,
        reason: `Malware scan ${p.malwareStatus}; no verified extracted text was sent.` });
      continue;
    }
    const profileShare = profileShares.find(s => s.careClientId === p.clientId)!;
    included.push(entry(`care-plan:${p.id}`, `Current care plan ${p.id}: ${p.fileName}`,
      `/client-profiles/${profileShare.profileId}`,
      { content: p.extractedText, planDate: p.planDate, uploadedAt: p.uploadedAt,
        meaning: "Intended support only; not evidence that care was delivered." }));
  }
  // Do not imply that excluded uploads were cross-referenced. A complete
  // service-wide result requires making them eligible first.
  const inventory = included.map(({ ref, hash, label, href }) => ({ ref, hash, label, href }));
  // Packing changed to budget complete prompts; old cursors must not refer to
  // different source fragments after an upgrade.
  const fingerprint = hash(JSON.stringify({ format: 3, inventory, excluded }));
  const criteria = questions.map(q => ({ id: q.id, ref: `kloe:${q.id}`, question: q.questionText,
    kloeId: q.kloeId, code: kloes.find(k => k.id === q.kloeId)?.code,
    currentRating: kloes.find(k => k.id === q.kloeId)?.rating ?? null }));
  let batches: ReturnType<typeof packServiceSources> = [];
  let pieces: ServicePiece[] = [];
  let error: string | null = null;
  try {
    pieces = buildServicePieces(included);
    batches = packServicePieces(pieces);
    if (batches.length > SERVICE_MAX_BATCHES)
      error = `Review requires ${batches.length} evidence passes; supported ceiling is ${SERVICE_MAX_BATCHES}. No sources were omitted or findings published.`;
    // Reject an irreducible criteria/reference envelope before buying evidence
    // passes. Observation overflow, in contrast, is handled by saved reductions.
    if (!error && promptSize(findingMessages(JSON.stringify({ observations: [], criteria }),
      new Set(inventory.map(x => x.ref)), new Set(criteria.map(q => Number(q.ref.slice(5)))),
      synthesisInstruction)) > SERVICE_SYNTHESIS_CHARS)
      error = "All criteria and source references alone exceed the bounded synthesis capacity. No AI passes were started and no sources were omitted.";
  } catch (e) {
    const err = e as Error & { cause?: { message?: string; code?: string } };
    const causeMsg = err.cause?.message
      ? ` (cause: ${err.cause.code ? `${err.cause.code}: ` : ""}${err.cause.message})`
      : "";
    error = `${err.message}${causeMsg}`;
  }
  return { inventory, excluded, fingerprint, batches, pieces, criteria, error,
    kloes: kloes.map(k => ({ id: k.id, code: k.code, title: k.question, rating: k.rating,
      notes: k.notes, questionCount: questions.filter(q => q.kloeId === k.id).length })) };
}

export type ServicePiece = {
  key: string;
  ref: string;
  part: number;
  parts: number;
  text: string;
  hash: string;
  label: string;
  href: string;
};

export type ServiceBatch = {
  text: string;
  refs: Set<string>;
  items: { key: string; ref: string; hash: string; label: string; href: string }[];
};

export function servicePieceKey(ref: string, part: number, parts: number) {
  return parts <= 1 ? ref : `${ref}#part:${part}/${parts}`;
}

export function serviceBaseRef(key: string) {
  const idx = key.indexOf("#part:");
  return idx === -1 ? key : key.slice(0, idx);
}

function batchFits(records: { ref: string; part: number; parts: number; text: string }[]) {
  return promptSize(findingMessages(JSON.stringify({ records }),
    new Set(records.map(p => p.ref)), new Set(), extractionInstruction)) <= SERVICE_PASS_CHARS;
}

export function buildServicePieces(included: Pick<Entry, "ref" | "text" | "hash" | "label" | "href">[]): ServicePiece[] {
  const pieces: ServicePiece[] = [];
  for (const e of included) {
    const chars = Array.from(e.text);
    // A fragment carries its own source ref; exact JSON escaping is included
    // in the size check, so even one huge source is not silently truncated.
    const fragments: string[] = [];
    for (let start = 0; start < chars.length;) {
      let end = Math.min(start + 18_000, chars.length);
      while (!batchFits([{ ref: e.ref, part: 99999, parts: 99999,
        text: chars.slice(start, end).join("") }])) {
        end = Math.floor((start + end) / 2);
        if (end <= start) throw new Error(`Source ${e.ref} cannot fit in a model pass.`);
      }
      fragments.push(chars.slice(start, end).join(""));
      start = end;
    }
    for (let n = 0; n < fragments.length; n++) {
      const part = n + 1;
      const parts = fragments.length;
      pieces.push({
        key: servicePieceKey(e.ref, part, parts),
        ref: e.ref,
        part,
        parts,
        text: fragments[n],
        hash: e.hash,
        label: e.label,
        href: e.href,
      });
    }
  }
  return pieces;
}

export function packServicePieces(pieces: ServicePiece[]): ServiceBatch[] {
  const batches: ServiceBatch[] = [];
  let group: ServicePiece[] = [];
  const toPayload = (items: ServicePiece[]) => items.map(({ ref, part, parts, text }) => ({ ref, part, parts, text }));
  const flush = () => {
    if (group.length) {
      batches.push({
        text: JSON.stringify({ records: toPayload(group) }),
        refs: new Set(group.map(x => x.ref)),
        items: group.map(({ key, ref, hash: itemHash, label, href }) => ({ key, ref, hash: itemHash, label, href })),
      });
    }
    group = [];
  };
  for (const piece of pieces) {
    if (group.length && !batchFits(toPayload([...group, piece]))) flush();
    group.push(piece);
    if (!batchFits(toPayload(group)))
      throw new Error(`Source ${piece.ref} cannot fit in a model pass.`);
  }
  flush();
  return batches;
}

export function packServiceSources(included: Pick<Entry, "ref" | "text">[]) {
  const entries = included.map(e => ({ ...e, hash: "", label: e.ref, href: "" }));
  return packServicePieces(buildServicePieces(entries));
}
