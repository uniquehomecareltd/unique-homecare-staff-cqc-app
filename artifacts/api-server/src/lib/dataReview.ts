import {
  db,
  actionsTable,
  evidenceTable,
  auditsTable,
  responsiveCareTable,
  kloesTable,
  managerDataReviewsTable,
  type DataReviewRecordType,
  type DataReviewDecision,
  type ManagerDataReview,
} from "@workspace/db";

export type { DataReviewRecordType, DataReviewDecision };

const DEMO_ASSIGNEE_SUBSTRINGS = ["jane smith", "care coordinator"];
const DEMO_TEXT_RE = /\b(demo|sample|example)\b/i;
const SEED_EVIDENCE_DATE = "2026-06-08";

export function formatIsoDate(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  const str = String(value).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(str)) return str.slice(0, 10);
  const parsed = new Date(str);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString().slice(0, 10);
}

export function flagActionReasons(action: { assignee: string | null; title: string; description: string | null }): string[] {
  const reasons: string[] = [];
  const normAssignee = (action.assignee ?? "").trim().replace(/\s+/g, " ").toLowerCase();
  if (DEMO_ASSIGNEE_SUBSTRINGS.some((needle) => normAssignee.includes(needle))) {
    reasons.push(`Assignee is "${(action.assignee ?? "").trim()}"`);
  }
  if (DEMO_TEXT_RE.test(action.title) || (action.description && DEMO_TEXT_RE.test(action.description))) {
    reasons.push("Title or description mentions demo/sample/example");
  }
  return reasons;
}

export function flagEvidenceReasons(evidence: { createdAt: Date | string }): string[] {
  const iso = formatIsoDate(evidence.createdAt);
  if (iso === SEED_EVIDENCE_DATE) {
    return ["Created on 08/06/2026 (initial seed date)"];
  }
  return [];
}

export function flagAuditReasons(audit: { auditDate: string | null }): string[] {
  const iso = formatIsoDate(audit.auditDate);
  if (iso && iso.startsWith("2025-")) {
    return ["Legacy audit record dated in 2025"];
  }
  return [];
}

export function flagResponsiveCareReasons(record: { seedKey: string | null }): string[] {
  if (record.seedKey !== null && record.seedKey.trim() !== "") {
    return [`Seeded example record (seed_key: ${record.seedKey})`];
  }
  return [];
}

export interface ReviewDecisionSets {
  archived: Record<DataReviewRecordType, Set<number>>;
  confirmedReal: Record<DataReviewRecordType, Set<number>>;
  misfiledHr: Record<DataReviewRecordType, Set<number>>;
  byKey: Map<string, ManagerDataReview>;
}

export function decisionKey(recordType: DataReviewRecordType, recordId: number): string {
  return `${recordType}:${recordId}`;
}

export function buildDecisionSets(rows: ManagerDataReview[]): ReviewDecisionSets {
  const archived: Record<DataReviewRecordType, Set<number>> = {
    action: new Set(),
    evidence: new Set(),
    audit: new Set(),
    responsive_care: new Set(),
  };
  const confirmedReal: Record<DataReviewRecordType, Set<number>> = {
    action: new Set(),
    evidence: new Set(),
    audit: new Set(),
    responsive_care: new Set(),
  };
  const misfiledHr: Record<DataReviewRecordType, Set<number>> = {
    action: new Set(),
    evidence: new Set(),
    audit: new Set(),
    responsive_care: new Set(),
  };
  const byKey = new Map<string, ManagerDataReview>();
  for (const row of rows) {
    const type = row.recordType as DataReviewRecordType;
    if (!(type in archived)) continue;
    byKey.set(decisionKey(type, row.recordId), row);
    if (row.decision === "archived") archived[type].add(row.recordId);
    else if (row.decision === "confirmed_real") confirmedReal[type].add(row.recordId);
    else if (row.decision === "misfiled_hr") misfiledHr[type].add(row.recordId);
  }
  return { archived, confirmedReal, misfiledHr, byKey };
}

export async function loadReviewDecisionSets(
  connection: Pick<typeof db, "select"> = db,
): Promise<ReviewDecisionSets> {
  const rows = await connection.select().from(managerDataReviewsTable);
  return buildDecisionSets(rows);
}

export interface DataReviewItem {
  recordType: DataReviewRecordType;
  recordId: number;
  title: string;
  subtitle: string | null;
  date: string | null;
  status: string | null;
  reasons: string[];
  detail: string | null;
  href: string;
  decision: DataReviewDecision | null;
  decisionNote: string | null;
  decidedByName: string | null;
  decidedAt: string | null;
}

export async function buildDataReviewSummary(connection: Pick<typeof db, "select"> = db) {
  const [actions, evidence, audits, responsive, kloes, reviewRows] = await Promise.all([
    connection.select().from(actionsTable).orderBy(actionsTable.id),
    connection.select().from(evidenceTable).orderBy(evidenceTable.id),
    connection.select().from(auditsTable).orderBy(auditsTable.id),
    connection.select().from(responsiveCareTable).orderBy(responsiveCareTable.id),
    connection.select({ id: kloesTable.id, code: kloesTable.code }).from(kloesTable),
    connection.select().from(managerDataReviewsTable),
  ]);

  const kloeCodeById = new Map(kloes.map((k) => [k.id, k.code]));
  const { byKey } = buildDecisionSets(reviewRows);
  const items: DataReviewItem[] = [];

  for (const a of actions) {
    const reasons = flagActionReasons(a);
    const existing = byKey.get(decisionKey("action", a.id));
    if (reasons.length === 0 && !existing) continue;
    const kloeCode = kloeCodeById.get(a.kloeId);
    items.push({
      recordType: "action",
      recordId: a.id,
      title: a.title,
      subtitle: [kloeCode, a.assignee ? `Owner: ${a.assignee}` : null].filter(Boolean).join(" · ") || null,
      date: formatIsoDate(a.dueDate) ?? formatIsoDate(a.createdAt),
      status: a.status,
      reasons: reasons.length ? reasons : ["Reviewed manually"],
      detail: a.description ?? null,
      href: "/actions",
      decision: (existing?.decision as DataReviewDecision | undefined) ?? null,
      decisionNote: existing?.note ?? null,
      decidedByName: existing?.decidedByName ?? null,
      decidedAt: existing ? existing.decidedAt.toISOString() : null,
    });
  }

  for (const e of evidence) {
    const reasons = flagEvidenceReasons(e);
    const existing = byKey.get(decisionKey("evidence", e.id));
    if (reasons.length === 0 && !existing) continue;
    const kloeCode = kloeCodeById.get(e.kloeId);
    items.push({
      recordType: "evidence",
      recordId: e.id,
      title: e.title,
      subtitle: [kloeCode, e.evidenceType].filter(Boolean).join(" · ") || null,
      date: formatIsoDate(e.createdAt),
      status: e.evidenceType,
      reasons: reasons.length ? reasons : ["Reviewed manually"],
      detail: e.description ?? null,
      href: "/evidence",
      decision: (existing?.decision as DataReviewDecision | undefined) ?? null,
      decisionNote: existing?.note ?? null,
      decidedByName: existing?.decidedByName ?? null,
      decidedAt: existing ? existing.decidedAt.toISOString() : null,
    });
  }

  for (const a of audits) {
    const reasons = flagAuditReasons(a);
    const existing = byKey.get(decisionKey("audit", a.id));
    if (reasons.length === 0 && !existing) continue;
    items.push({
      recordType: "audit",
      recordId: a.id,
      title: a.title,
      subtitle: a.conductedBy ? `Conducted by: ${a.conductedBy}` : null,
      date: formatIsoDate(a.auditDate) ?? formatIsoDate(a.createdAt),
      status: a.overallRating ?? (a.inspectionType ?? "Legacy"),
      reasons: reasons.length ? reasons : ["Reviewed manually"],
      detail: a.notes ?? null,
      href: `/audits?inspection=${a.id}`,
      decision: (existing?.decision as DataReviewDecision | undefined) ?? null,
      decisionNote: existing?.note ?? null,
      decidedByName: existing?.decidedByName ?? null,
      decidedAt: existing ? existing.decidedAt.toISOString() : null,
    });
  }

  for (const r of responsive) {
    const reasons = flagResponsiveCareReasons(r);
    const existing = byKey.get(decisionKey("responsive_care", r.id));
    if (reasons.length === 0 && !existing) continue;
    items.push({
      recordType: "responsive_care",
      recordId: r.id,
      title: r.clientName,
      subtitle: r.triggerType ? `${r.raisedBy} · ${r.triggerType}` : r.raisedBy,
      date: formatIsoDate(r.identifiedDate) ?? formatIsoDate(r.createdAt),
      status: r.status,
      reasons: reasons.length ? reasons : ["Reviewed manually"],
      detail: r.requestIdentified,
      href: `/responsive-care?record=${r.id}`,
      decision: (existing?.decision as DataReviewDecision | undefined) ?? null,
      decisionNote: existing?.note ?? null,
      decidedByName: existing?.decidedByName ?? null,
      decidedAt: existing ? existing.decidedAt.toISOString() : null,
    });
  }

  const pending = items.filter((i) => i.decision === null).length;
  const confirmedReal = items.filter((i) => i.decision === "confirmed_real").length;
  const archived = items.filter((i) => i.decision === "archived" || i.decision === "misfiled_hr").length;

  return {
    items,
    counts: {
      total: items.length,
      pending,
      confirmedReal,
      archived,
    },
  };
}
