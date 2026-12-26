import { and, eq, gte, inArray, isNull, or, sql } from "drizzle-orm";
import {
  accountRecoveryTokensTable,
  appDataSeedsTable,
  auditFindingsTable,
  auditsTable,
  db,
  documentsTable,
  evidenceTable,
  improvementsTable,
  kloesTable,
  readinessReportsTable,
  serviceFileScansTable,
  serviceReviewsTable,
  sessionsTable,
  staffInvitesTable,
  usersTable,
} from "@workspace/db";
import { logger } from "./logger";
import { generateAndSaveReadinessReport, type GeneratedReadinessReport } from "./readinessReportGenerator";

export const KLO32_MAINTENANCE_SEED_KEY = "klo32-portal-gap-closure-2026-12-21";
export const KLO32_READINESS_SEED_KEY = "klo32-readiness-report-2026-12-21";
export const KLO32_SERVICE_REVIEW_RESUME_SEED_KEY = "klo32-service-review-resume-2026-12-21";
export const KLO32_SERVICE_REVIEW_RESUME_2_SEED_KEY = "klo32-service-review-resume-2-2026-12-21";

const IMPROVEMENT_2_TITLE = "Introducing a new KLOE portal";
const IMPROVEMENT_2_REVIEW_RESULT =
  "Completed 21/12/2026: The Homecare Kloe CQC portal is live and in active governance use by the Registered Manager, holding the Evidence Library, monthly audits, questionnaires, improvements and readiness reporting. Closed with Registered Manager approval.";

const EXPECTED_KLOE_CODES: Readonly<Record<number, string>> = {
  6: "E1",
  7: "E2",
  5: "S5",
  17: "W1",
  2: "S2",
};

const S5_INFECTION_ESCALATION_TITLE =
  "Improvements #62 and #101 (Completed): suspected infections escalated to GP surgery, office and district nurses";

interface MaintenanceEvidenceRow {
  kloeId: number;
  evidenceType: string;
  title: string;
  description: string;
  requiresCompletedImprovements?: readonly number[];
}

export const KLO32_EVIDENCE_ROWS: readonly MaintenanceEvidenceRow[] = [
  {
    kloeId: 6,
    evidenceType: "Observation",
    title: "Improvement #118 (Completed): Kath Jackson supported to get medical checks and mobility support after a fall (Sep-Oct 2026)",
    description:
      "Source: Replit portal > Improvements, #118 (Completed, identified 21/09/2026, KLOE E1). On 21/09/2026 the care professional took Kath's blood pressure after a fall; on 22/09/2026 a care professional took Kath to the doctor's, and on 24/09/2026 to hospital for an X-ray. On 29/09/2026 a care professional set up Kath's new walker. Outcome recorded: Kath was supported to get medical checks after her fall and with her mobility afterwards. Added 21/12/2026 by KLOE from existing portal records.",
  },
  {
    kloeId: 6,
    evidenceType: "Observation",
    title: "Responsive Care #4 (Completed): visits reorganised after a fall so support was targeted at the time of greatest risk",
    description:
      "Source: Replit portal > Responsive Care, record #4 (Completed; identified 31/08/2026, implemented 02/09/2026; raised by staff; outcome Improved). Following a fall, the client needed additional support later in the day to be safely settled for bed. The weekly care allowance was reviewed and the visit schedule reorganised so more visits could be provided within the same overall allocation, decided with the client and the homecare team. Difference made: support was targeted at the time of greatest risk, helping reduce the risk of further falls. Added 21/12/2026 by KLOE from existing portal records.",
  },
  {
    kloeId: 7,
    evidenceType: "Survey",
    title: "November 2026 staff supervisions completed with Michelle (Staff Development #30-#34)",
    description:
      "Source: Replit portal > Staff Development, supervision forms #30 (Ann), #31 (Matthew), #32 (Beth), #33 (Sharon) completed 22/11/2026 and #34 (Metin) completed 18/11/2026, supervisor Michelle. Evidence of structured one-to-one supervision of care staff skills and practice. Two further November supervision forms (#28, #29) remain draft. Added 21/12/2026 by KLOE from existing portal records.",
  },
  {
    kloeId: 7,
    evidenceType: "Other",
    title: "Improvement #33 (Completed): structured induction programme with weekly reflection for new care professionals",
    description:
      "Source: Replit portal > Improvements, #33 (Completed, identified 14/04/2026, KLOE E2). Office records show a weekly induction programme with reflection for new staff: weeks 1-10 for one new care professional between 14/04/2026 and 28/07/2026 (including moving and handling in week 6), induction for other new starters, and development chats. Impact: new care professionals received staged induction with regular reflection, supporting safe and consistent practice. Added 21/12/2026 by KLOE from existing portal records.",
  },
  {
    kloeId: 7,
    evidenceType: "Observation",
    title: "Improvement #49 (Completed): spot check action - checking the care plan and ADL tasks at every visit",
    description:
      "Source: Replit portal > Improvements, #49 (Completed, identified 28/08/2026, KLOE E2). A spot check and supervision visit found kind, person-centred practice but identified that relying on familiarity could mean tasks or changes are missed. The care professional was reminded to refer to the client's current care plan and ADL tasks during every visit; the action was followed up at a later spot check and catch-up and marked completed. Added 21/12/2026 by KLOE from existing portal records.",
  },
  {
    kloeId: 5,
    evidenceType: "Policy",
    title: "Infection prevention and control - 2027 Edition (Documents #25, uploaded 20/12/2026)",
    description:
      "Source: Replit portal > Documents, #25 06_Infection_prevention_and_control_2027.docx (status done, uploaded 20/12/2026 16:23 GMT), part of the unified 2027 policy suite aligned across the portal and Zoho Connect. Current IPC policy covering standard precautions, PPE, cleaning, waste, sharps and infectious illness. Note: this is policy evidence only; an observed IPC practice audit or IPC spot-check observation is still a genuine gap for the Registered Manager to provide. Added 21/12/2026 by KLOE from existing portal records.",
  },
  {
    kloeId: 5,
    evidenceType: "Observation",
    title: S5_INFECTION_ESCALATION_TITLE,
    description:
      "Source: Replit portal > Improvements, #62 (Completed, KLOE E5) Graham Holland: red, warm legs and a suspected leg infection escalated to the GP surgery, office and district nurses; and #101 (Completed, KLOE E5) Kathleen Pogson: suspected urine infection reported, surgery contacted and antibiotics started. Evidence that staff recognise and escalate signs of infection promptly. Does not replace an IPC practice audit. Added 21/12/2026 by KLOE from existing portal records.",
    requiresCompletedImprovements: [62, 101],
  },
  {
    kloeId: 17,
    evidenceType: "Policy",
    title: "Governance, leadership and document control - 2027 Edition (Documents #12, uploaded 20/12/2026)",
    description:
      "Source: Replit portal > Documents, #12 02_Governance_leadership_and_document_control_2027.docx (status done, uploaded 20/12/2026 16:23 GMT), part of the unified 2027 policy suite. Sets out governance and leadership arrangements supporting the service vision and strategy. Added 21/12/2026 by KLOE from existing portal records.",
  },
  {
    kloeId: 17,
    evidenceType: "Survey",
    title: "Family surveys (12 submitted, 21/06/2026-19/11/2026) and compliments (5, Sep-Nov 2026) reflecting the experience of the service",
    description:
      "Source: Replit portal > Family Surveys: 12 submitted between 21/06/2026 and 19/11/2026 (5 still pending); Feedback: 5 compliments dated 07/09/2026-23/11/2026. Provides feedback from people who use the service and their families on their experience of care. Added 21/12/2026 by KLOE from existing portal records.",
  },
  {
    kloeId: 17,
    evidenceType: "Audit",
    title: "Data Review governance audit trail: 0 pending decisions (checked 21/12/2026)",
    description:
      "Source: Replit portal > Data Review (manager_data_reviews), checked 21/12/2026: 0 flagged items pending a decision. Recorded decisions: evidence archived 9, audit archived 3, action archived 3, responsive care confirmed real 4, responsive care misfiled to HR 1. Shows management review of portal records so archived or misfiled items are excluded from evidence. Added 21/12/2026 by KLOE from existing portal records.",
  },
  {
    kloeId: 2,
    evidenceType: "Audit",
    title: "Improvement #46 (Completed): AxisCare medical notes and emergency contacts completed from verified records (18/12/2026)",
    description:
      "Source: Replit portal > Improvements, #46 (Completed, identified 18/12/2026, KLOE S2). An audit of 28 active AxisCare client profiles found blank or incomplete medical notes and missing emergency contacts. Verified medical summaries were synced into AxisCare Medical Notes for all 16 clients with blank or incomplete notes, and verified emergency contacts were added or updated for 5 clients on 18/12/2026. Impact: care staff have fuller medical information and emergency contact details available in AxisCare. Added 21/12/2026 by KLOE from existing portal records.",
  },
  {
    kloeId: 2,
    evidenceType: "Observation",
    title: "Visit spot checks reviewed: 10 of 14 reviewed (Sep-Dec 2026)",
    description:
      "Source: Replit portal > Visit Spot Checks, checked 21/12/2026: 14 spot checks, 10 reviewed (#3, #4, #5, #7, #9, #10, #11, #12, #13, #14; dated 15/09/2026-11/12/2026), 1 submitted awaiting review (#6) and 3 draft (#1, #2, #8). Reviewed spot checks observe care practice and safety in people's homes. Added 21/12/2026 by KLOE from existing portal records.",
  },
  {
    kloeId: 2,
    evidenceType: "Policy",
    title: "Health, safety, equipment and safe working - 2027 Edition (Documents #13, uploaded 20/12/2026)",
    description:
      "Source: Replit portal > Documents, #13 07_Health_safety_equipment_and_safe_working_2027.docx (status done, uploaded 20/12/2026 16:23 GMT), part of the unified 2027 policy suite, covering home and office safety, moving and handling, falls, fire, lone working and transport. Added 21/12/2026 by KLOE from existing portal records.",
  },
];

type DbLike = Pick<typeof db, "select" | "insert" | "update" | "delete" | "execute">;

function norm(value: string | null | undefined): string {
  return (value ?? "").trim().toLowerCase();
}

async function hasDocumentReferences(tx: DbLike, documentId: number): Promise<boolean> {
  const [auditRef] = await tx
    .select({ id: auditsTable.id })
    .from(auditsTable)
    .where(eq(auditsTable.reportDocumentId, documentId))
    .limit(1);
  if (auditRef) return true;

  const [findingRef] = await tx
    .select({ id: auditFindingsTable.id })
    .from(auditFindingsTable)
    .where(eq(auditFindingsTable.documentId, documentId))
    .limit(1);
  return Boolean(findingRef);
}

export interface Klo32MaintenanceSummary {
  skipped: boolean;
  archivedStaffCodes: string[];
  deletedErrorDocIds: number[];
  closedImprovement2: boolean;
  openTargetsUpdated: number;
  monitoringTargetsUpdated: number;
  insertedEvidenceIds: number[];
  skippedS5InfectionRow: boolean;
  resumedServiceReview: boolean;
}

export async function runKlo32MaintenanceTx(tx: DbLike): Promise<Klo32MaintenanceSummary> {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${KLO32_MAINTENANCE_SEED_KEY}))`);

  const [existingSeed] = await tx
    .select({ key: appDataSeedsTable.key })
    .from(appDataSeedsTable)
    .where(eq(appDataSeedsTable.key, KLO32_MAINTENANCE_SEED_KEY));
  if (existingSeed) {
    return {
      skipped: true,
      archivedStaffCodes: [],
      deletedErrorDocIds: [],
      closedImprovement2: false,
      openTargetsUpdated: 0,
      monitoringTargetsUpdated: 0,
      insertedEvidenceIds: [],
      skippedS5InfectionRow: false,
      resumedServiceReview: false,
    };
  }

  const now = new Date();

  // 1) Archive UH-010 (Kaili Guo) and UH-019 (Chloe) non-destructively
  const targetUsers = await tx
    .select({
      id: usersTable.id,
      staffCode: usersTable.staffCode,
      firstName: usersTable.firstName,
      lastName: usersTable.lastName,
      email: usersTable.email,
      archivedAt: usersTable.archivedAt,
    })
    .from(usersTable)
    .where(inArray(usersTable.staffCode, ["UH-010", "UH-019"]));

  const uh010 = targetUsers.find((u) => u.staffCode === "UH-010");
  const uh019 = targetUsers.find((u) => u.staffCode === "UH-019");
  if (!uh010 || norm(uh010.firstName) !== "kaili" || norm(uh010.lastName) !== "guo") {
    throw new Error("KLO-32 guard failed: UH-010 (Kaili Guo) not found or name mismatch.");
  }
  if (!uh019 || norm(uh019.firstName) !== "chloe") {
    throw new Error("KLO-32 guard failed: UH-019 (Chloe) not found or first name mismatch.");
  }

  const archivedStaffCodes: string[] = [];
  for (const person of [uh010, uh019]) {
    await tx
      .update(usersTable)
      .set({
        archivedAt: person.archivedAt ?? now,
        isVisitMentor: false,
      })
      .where(eq(usersTable.id, person.id));

    await tx.delete(sessionsTable).where(sql`${sessionsTable.sess}->'user'->>'id' = ${person.id}`);

    await tx
      .update(accountRecoveryTokensTable)
      .set({ revokedAt: now })
      .where(and(eq(accountRecoveryTokensTable.userId, person.id), isNull(accountRecoveryTokensTable.revokedAt)));

    if (person.email || person.staffCode) {
      await tx
        .update(staffInvitesTable)
        .set({ usedAt: now })
        .where(
          and(
            isNull(staffInvitesTable.usedAt),
            or(
              person.email ? eq(staffInvitesTable.email, person.email) : undefined,
              person.staffCode ? eq(staffInvitesTable.staffCode, person.staffCode) : undefined
            )
          )
        );
    }
    archivedStaffCodes.push(person.staffCode!);
  }

  // 2) Verify and remove superseded error documents 5, 6, 7
  const candidateDocs = await tx
    .select({
      id: documentsTable.id,
      fileName: documentsTable.fileName,
      status: documentsTable.status,
      createdAt: documentsTable.createdAt,
    })
    .from(documentsTable)
    .where(inArray(documentsTable.id, [5, 6, 7]));

  const verifiedErrorDocIds: number[] = [];
  for (const doc of candidateDocs) {
    if (doc.status !== "error") {
      throw new Error(`KLO-32 guard failed: document #${doc.id} status is '${doc.status}', expected 'error'.`);
    }
    const createdDateUtc = doc.createdAt.toISOString().slice(0, 10);
    if (createdDateUtc !== "2026-12-18") {
      throw new Error(`KLO-32 guard failed: document #${doc.id} created date is '${createdDateUtc}', expected '2026-12-18'.`);
    }
    const [doneDup] = await tx
      .select({ id: documentsTable.id })
      .from(documentsTable)
      .where(
        and(
          sql`${documentsTable.id} <> ${doc.id}`,
          eq(documentsTable.status, "done"),
          sql`lower(btrim(${documentsTable.fileName})) = lower(btrim(${doc.fileName}))`
        )
      )
      .limit(1);
    if (!doneDup) {
      throw new Error(`KLO-32 guard failed: document #${doc.id} ('${doc.fileName}') has no 'done' duplicate.`);
    }
    if (await hasDocumentReferences(tx, doc.id)) {
      throw new Error(`KLO-32 guard failed: document #${doc.id} is referenced by audits or audit_findings.`);
    }
    verifiedErrorDocIds.push(doc.id);
  }

  const deletedErrorDocIds: number[] = [];
  if (verifiedErrorDocIds.length > 0) {
    await tx
      .delete(serviceFileScansTable)
      .where(inArray(serviceFileScansTable.ref, ["document:5", "document:6", "document:7"]));

    const deleted = await tx
      .delete(documentsTable)
      .where(and(inArray(documentsTable.id, verifiedErrorDocIds), eq(documentsTable.status, "error")))
      .returning({ id: documentsTable.id });
    for (const row of deleted) deletedErrorDocIds.push(row.id);
  }

  // 3a) Close improvement #2
  const [imp2] = await tx
    .select({ id: improvementsTable.id, title: improvementsTable.title })
    .from(improvementsTable)
    .where(eq(improvementsTable.id, 2));
  if (!imp2 || imp2.title !== IMPROVEMENT_2_TITLE) {
    throw new Error(`KLO-32 guard failed: improvement #2 missing or unexpected title '${imp2?.title ?? ""}'.`);
  }
  await tx
    .update(improvementsTable)
    .set({
      status: "Completed",
      reviewResult: IMPROVEMENT_2_REVIEW_RESULT,
      updatedAt: now,
    })
    .where(eq(improvementsTable.id, 2));

  // 3b) Populate missing target_review_date on Open and Monitoring improvements
  const updatedOpen = await tx
    .update(improvementsTable)
    .set({ targetReviewDate: "2026-12-31", updatedAt: now })
    .where(and(eq(improvementsTable.status, "Open"), isNull(improvementsTable.targetReviewDate)))
    .returning({ id: improvementsTable.id });

  const updatedMonitoring = await tx
    .update(improvementsTable)
    .set({ targetReviewDate: "2027-03-31", updatedAt: now })
    .where(and(eq(improvementsTable.status, "Monitoring"), isNull(improvementsTable.targetReviewDate)))
    .returning({ id: improvementsTable.id });

  // 4) Verify KLOE ID -> code mapping and insert idempotent evidence rows
  const targetKloeIds = Object.keys(EXPECTED_KLOE_CODES).map(Number);
  const kloeRows = await tx
    .select({ id: kloesTable.id, code: kloesTable.code })
    .from(kloesTable)
    .where(inArray(kloesTable.id, targetKloeIds));
  for (const [idStr, expectedCode] of Object.entries(EXPECTED_KLOE_CODES)) {
    const id = Number(idStr);
    const found = kloeRows.find((k) => k.id === id);
    if (!found || found.code !== expectedCode) {
      throw new Error(`KLO-32 guard failed: KLOE id ${id} expected '${expectedCode}', got '${found?.code ?? "missing"}'.`);
    }
  }

  const completedCheckRows = await tx
    .select({ id: improvementsTable.id, status: improvementsTable.status })
    .from(improvementsTable)
    .where(inArray(improvementsTable.id, [62, 101]));
  const both62And101Completed =
    completedCheckRows.length === 2 && completedCheckRows.every((r) => r.status === "Completed");

  const insertedEvidenceIds: number[] = [];
  let skippedS5InfectionRow = false;

  for (const item of KLO32_EVIDENCE_ROWS) {
    if (item.requiresCompletedImprovements && !both62And101Completed) {
      skippedS5InfectionRow = true;
      logger.warn(
        { title: item.title, improvements: completedCheckRows },
        "KLO-32 maintenance: skipping S5 infection evidence row because improvements #62/#101 are not both Completed"
      );
      continue;
    }

    const [existing] = await tx
      .select({ id: evidenceTable.id })
      .from(evidenceTable)
      .where(and(eq(evidenceTable.kloeId, item.kloeId), eq(evidenceTable.title, item.title)))
      .limit(1);
    if (existing) continue;

    const [inserted] = await tx
      .insert(evidenceTable)
      .values({
        kloeId: item.kloeId,
        evidenceType: item.evidenceType,
        title: item.title,
        description: item.description,
      })
      .returning({ id: evidenceTable.id });
    if (inserted) insertedEvidenceIds.push(inserted.id);
  }

  // 5) Resume failed service review #1 (preserving cursor, intermediate, and included)
  let resumedServiceReview = false;
  const [sr] = await tx
    .select()
    .from(serviceReviewsTable)
    .where(eq(serviceReviewsTable.id, 1));
  if (sr && sr.status === "failed" && !sr.leaseToken && (!sr.leaseUntil || sr.leaseUntil <= now)) {
    await tx
      .update(serviceReviewsTable)
      .set({
        status: "pending",
        error: null,
        stepAttempts: 0,
        retryAvailableAt: null,
        leaseToken: null,
        leaseUntil: null,
        version: sr.version + 1,
      })
      .where(and(eq(serviceReviewsTable.id, 1), eq(serviceReviewsTable.version, sr.version)));
    resumedServiceReview = true;
  }

  await tx
    .insert(appDataSeedsTable)
    .values({ key: KLO32_MAINTENANCE_SEED_KEY })
    .onConflictDoNothing();

  return {
    skipped: false,
    archivedStaffCodes,
    deletedErrorDocIds,
    closedImprovement2: true,
    openTargetsUpdated: updatedOpen.length,
    monitoringTargetsUpdated: updatedMonitoring.length,
    insertedEvidenceIds,
    skippedS5InfectionRow,
    resumedServiceReview,
  };
}

export async function runKlo32ReadinessReport(
  generator: () => Promise<GeneratedReadinessReport> = generateAndSaveReadinessReport
): Promise<boolean> {
  const [seed] = await db
    .select({ key: appDataSeedsTable.key })
    .from(appDataSeedsTable)
    .where(eq(appDataSeedsTable.key, KLO32_READINESS_SEED_KEY));
  if (seed) return false;

  const lockResult = await db.execute(
    sql`SELECT pg_try_advisory_lock(hashtext(${KLO32_READINESS_SEED_KEY})) AS locked`
  );
  const locked = Boolean((lockResult.rows[0] as { locked?: boolean } | undefined)?.locked);
  if (!locked) return false;

  try {
    const [seedRecheck] = await db
      .select({ key: appDataSeedsTable.key })
      .from(appDataSeedsTable)
      .where(eq(appDataSeedsTable.key, KLO32_READINESS_SEED_KEY));
    if (seedRecheck) return false;

    const [recentReport] = await db
      .select({ id: readinessReportsTable.id })
      .from(readinessReportsTable)
      .where(gte(readinessReportsTable.createdAt, new Date("2026-12-21T00:00:00Z")))
      .limit(1);
    if (recentReport) {
      await db
        .insert(appDataSeedsTable)
        .values({ key: KLO32_READINESS_SEED_KEY })
        .onConflictDoNothing();
      return false;
    }

    const report = await generator();
    await db
      .insert(appDataSeedsTable)
      .values({ key: KLO32_READINESS_SEED_KEY })
      .onConflictDoNothing();
    logger.info(
      { reportId: report.id, overallRating: report.overallRating, inspectionReadiness: report.inspectionReadiness },
      "KLO-32 startup maintenance generated fresh readiness report"
    );
    return true;
  } finally {
    await db.execute(sql`SELECT pg_advisory_unlock(hashtext(${KLO32_READINESS_SEED_KEY}))`).catch(() => {});
  }
}

export interface Klo32ServiceReviewResumeResult {
  skipped: boolean;
  resumed: boolean;
  recordedReady: boolean;
}

export async function runKlo32ServiceReviewResumeTx(
  tx: DbLike,
  seedKey: string = KLO32_SERVICE_REVIEW_RESUME_SEED_KEY,
): Promise<Klo32ServiceReviewResumeResult> {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${seedKey}))`);

  const [existingSeed] = await tx
    .select({ key: appDataSeedsTable.key })
    .from(appDataSeedsTable)
    .where(eq(appDataSeedsTable.key, seedKey));
  if (existingSeed) {
    return { skipped: true, resumed: false, recordedReady: false };
  }

  const now = new Date();
  const [sr] = await tx
    .select()
    .from(serviceReviewsTable)
    .where(eq(serviceReviewsTable.id, 1));

  if (!sr) {
    return { skipped: false, resumed: false, recordedReady: false };
  }

  if (sr.status === "ready") {
    await tx
      .insert(appDataSeedsTable)
      .values({ key: seedKey })
      .onConflictDoNothing();
    return { skipped: false, resumed: false, recordedReady: true };
  }

  const hasActiveLease = Boolean(sr.leaseToken) || Boolean(sr.leaseUntil && sr.leaseUntil > now);
  if (sr.status === "failed" && !hasActiveLease && (sr.error ?? "").startsWith("Failed query:")) {
    await tx
      .update(serviceReviewsTable)
      .set({
        status: "pending",
        error: null,
        stepAttempts: 0,
        retryAvailableAt: null,
        leaseToken: null,
        leaseUntil: null,
        version: sr.version + 1,
      })
      .where(and(eq(serviceReviewsTable.id, 1), eq(serviceReviewsTable.version, sr.version)));

    await tx
      .insert(appDataSeedsTable)
      .values({ key: seedKey })
      .onConflictDoNothing();

    return { skipped: false, resumed: true, recordedReady: false };
  }

  return { skipped: false, resumed: false, recordedReady: false };
}

export async function runKlo32ServiceReviewResume(
  seedKey: string = KLO32_SERVICE_REVIEW_RESUME_SEED_KEY,
): Promise<Klo32ServiceReviewResumeResult> {
  const [seed] = await db
    .select({ key: appDataSeedsTable.key })
    .from(appDataSeedsTable)
    .where(eq(appDataSeedsTable.key, seedKey));
  if (seed) {
    return { skipped: true, resumed: false, recordedReady: false };
  }

  const result = await db.transaction((tx) => runKlo32ServiceReviewResumeTx(tx, seedKey));
  if (result.resumed) {
    logger.info({ seedKey }, "KLO-32 one-time service review resume after transient database error committed");
  }
  return result;
}

export async function runKlo32Maintenance(): Promise<void> {
  const [seed] = await db
    .select({ key: appDataSeedsTable.key })
    .from(appDataSeedsTable)
    .where(eq(appDataSeedsTable.key, KLO32_MAINTENANCE_SEED_KEY));

  if (!seed) {
    const summary = await db.transaction((tx) => runKlo32MaintenanceTx(tx));
    if (!summary.skipped) {
      logger.info(summary, "KLO-32 one-time portal maintenance committed");
    }
  }

  // Step 6 runs after the maintenance transaction commits so the readiness report
  // uses the enriched evidence, and its own try/catch ensures failure never blocks startup.
  try {
    await runKlo32ReadinessReport();
  } catch (err) {
    logger.error({ err }, "KLO-32 startup readiness report generation failed");
  }

  try {
    await runKlo32ServiceReviewResume(KLO32_SERVICE_REVIEW_RESUME_SEED_KEY);
  } catch (err) {
    logger.error({ err }, "KLO-32 startup service review resume failed");
  }

  try {
    await runKlo32ServiceReviewResume(KLO32_SERVICE_REVIEW_RESUME_2_SEED_KEY);
  } catch (err) {
    logger.error({ err }, "KLO-32 startup service review resume #2 failed");
  }
}
