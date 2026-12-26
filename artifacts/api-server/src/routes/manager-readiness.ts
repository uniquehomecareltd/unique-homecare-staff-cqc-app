import { Router, type IRouter } from "express";
import { desc, eq } from "drizzle-orm";
import { z } from "zod/v4";
import {
  db,
  actionsTable,
  clientProfileSharesTable,
  clientProfilesTable,
  clientsTable,
  domainsTable,
  evidenceTable,
  kloesTable,
  monthlyAuditsTable,
  staffSurveysTable,
  visitSpotChecksTable,
} from "@workspace/db";
import { managerOnly } from "../middlewares/managerOnly";
import { loadReviewDecisionSets } from "../lib/dataReview";
import { buildDashboardRating } from "../lib/dashboardRating";
import {
  MONTHLY_AUDIT_TEMPLATE_CHECKS,
  buildActiveClientRoster,
  computeMonthlyAuditCoverage,
  findPossibleDuplicatesForInput,
  formatUkDate,
  groupPossibleDuplicateClients,
  toCsvRow,
} from "../lib/clientIntegrity";

const router: IRouter = Router();
router.use("/manager-tools", managerOnly);

const checkDuplicateSchema = z.object({
  name: z.string().trim().min(1).max(200),
  preferredName: z.string().trim().max(200).nullable().optional(),
  dateOfBirth: z.string().trim().max(20).nullable().optional(),
  excludeProfileId: z.string().uuid().nullable().optional(),
  excludeCareClientId: z.number().int().positive().nullable().optional(),
});

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

function currentMonthIso(): string {
  return new Date().toISOString().slice(0, 7);
}

async function loadRosterInputs() {
  const [profiles, careClients, shares] = await Promise.all([
    db
      .select({
        id: clientProfilesTable.id,
        name: clientProfilesTable.name,
        preferredName: clientProfilesTable.preferredName,
        dateOfBirth: clientProfilesTable.dateOfBirth,
        status: clientProfilesTable.status,
      })
      .from(clientProfilesTable),
    db
      .select({
        id: clientsTable.id,
        reference: clientsTable.reference,
        name: clientsTable.name,
        archivedAt: clientsTable.archivedAt,
      })
      .from(clientsTable),
    db
      .select({
        profileId: clientProfileSharesTable.profileId,
        careClientId: clientProfileSharesTable.careClientId,
      })
      .from(clientProfileSharesTable),
  ]);
  return { profiles, careClients, shares };
}

// POST /api/manager-tools/check-duplicate-client
router.post("/manager-tools/check-duplicate-client", async (req, res): Promise<void> => {
  const parsed = checkDuplicateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Provide a client name to check for duplicates." });
    return;
  }
  const { profiles, careClients } = await loadRosterInputs();
  const matches = findPossibleDuplicatesForInput(parsed.data, profiles, careClients);
  res.json({ matches });
});

// GET /api/manager-tools/missing-information
router.get("/manager-tools/missing-information", async (_req, res): Promise<void> => {
  const [{ profiles, careClients, shares }, spotChecks, staffSurveys, monthlyAudits] = await Promise.all([
    loadRosterInputs(),
    db
      .select({
        id: visitSpotChecksTable.id,
        mentorName: visitSpotChecksTable.mentorName,
        staffObserved: visitSpotChecksTable.staffObserved,
        clientIdentifier: visitSpotChecksTable.clientIdentifier,
        visitDate: visitSpotChecksTable.visitDate,
        status: visitSpotChecksTable.status,
        createdAt: visitSpotChecksTable.createdAt,
      })
      .from(visitSpotChecksTable)
      .orderBy(desc(visitSpotChecksTable.createdAt)),
    db
      .select({
        id: staffSurveysTable.id,
        staffName: staffSurveysTable.staffName,
        supervisorName: staffSurveysTable.supervisorName,
        surveyType: staffSurveysTable.surveyType,
        status: staffSurveysTable.status,
        createdAt: staffSurveysTable.createdAt,
      })
      .from(staffSurveysTable)
      .orderBy(desc(staffSurveysTable.createdAt)),
    db
      .select({
        id: monthlyAuditsTable.id,
        clientName: monthlyAuditsTable.clientName,
        clientIdentifier: monthlyAuditsTable.clientIdentifier,
        month: monthlyAuditsTable.month,
        status: monthlyAuditsTable.status,
        signedOffAt: monthlyAuditsTable.signedOffAt,
        signedOffByName: monthlyAuditsTable.signedOffByName,
      })
      .from(monthlyAuditsTable),
  ]);

  const roster = buildActiveClientRoster(profiles, careClients, shares);
  const possibleDuplicates = groupPossibleDuplicateClients(profiles, careClients, shares);

  const clientProfilesMissingDob = profiles
    .filter((p) => p.status !== "archived" && !p.dateOfBirth)
    .sort((a, b) => a.name.localeCompare(b.name, "en-GB"))
    .map((p) => ({
      id: p.id,
      name: p.name,
      status: p.status,
      href: `/client-profiles/${p.id}`,
    }));

  const draftClientProfiles = profiles
    .filter((p) => p.status === "draft")
    .sort((a, b) => a.name.localeCompare(b.name, "en-GB"))
    .map((p) => ({
      id: p.id,
      name: p.name,
      dateOfBirth: p.dateOfBirth,
      href: `/client-profiles/${p.id}`,
    }));

  const spotChecksMissingVisitDate = spotChecks
    .filter((s) => !s.visitDate)
    .map((s) => ({
      id: s.id,
      mentorName: s.mentorName,
      staffObserved: s.staffObserved,
      clientIdentifier: s.clientIdentifier,
      status: s.status,
      createdAt: s.createdAt.toISOString(),
      href: `/visit-spot-checks/${s.id}`,
    }));

  const draftStaffSurveys = staffSurveys
    .filter((s) => s.status === "draft")
    .map((s) => ({
      id: s.id,
      staffName: s.staffName,
      supervisorName: s.supervisorName,
      surveyType: s.surveyType,
      createdAt: s.createdAt.toISOString(),
      href: `/staff-surveys/${s.id}`,
    }));

  const monthsSet = new Set<string>([currentMonthIso(), ...monthlyAudits.map((a) => a.month)]);
  const months = Array.from(monthsSet).sort((a, b) => b.localeCompare(a));
  const monthlyAuditGaps = months
    .map((month) => {
      const monthRows = monthlyAudits.filter((a) => a.month === month);
      const coverage = computeMonthlyAuditCoverage(month, roster, monthRows);
      const unsignedAudits = monthRows
        .filter((a) => a.status !== "completed")
        .map((a) => ({
          id: a.id,
          clientName: a.clientName,
          status: a.status,
        }));
      return {
        month,
        activeClientCount: coverage.activeClientCount,
        auditedCount: coverage.auditedCount,
        signedOffCount: coverage.signedOffCount,
        unsignedCount: unsignedAudits.length,
        notAuditedCount: coverage.notAuditedCount,
        unsignedAudits,
        notAuditedClients: coverage.notAudited.map((c) => ({
          key: c.key,
          clientName: c.clientName,
          reference: c.reference,
          href: c.href,
        })),
      };
    })
    .filter((g) => g.unsignedCount > 0 || g.notAuditedCount > 0);

  res.json({
    counts: {
      clientProfilesMissingDob: clientProfilesMissingDob.length,
      draftClientProfiles: draftClientProfiles.length,
      spotChecksMissingVisitDate: spotChecksMissingVisitDate.length,
      draftStaffSurveys: draftStaffSurveys.length,
      monthsWithAuditGaps: monthlyAuditGaps.length,
      possibleDuplicates: possibleDuplicates.length,
    },
    activeRosterCount: roster.length,
    clientProfilesMissingDob,
    draftClientProfiles,
    spotChecksMissingVisitDate,
    draftStaffSurveys,
    monthlyAuditGaps,
    possibleDuplicates,
  });
});

// GET /api/manager-tools/monthly-audit-roster?month=YYYY-MM
router.get("/manager-tools/monthly-audit-roster", async (req, res): Promise<void> => {
  const rawMonth = typeof req.query.month === "string" ? req.query.month : currentMonthIso();
  if (!MONTH_RE.test(rawMonth)) {
    res.status(400).json({ error: "Month must be in YYYY-MM format." });
    return;
  }

  const [{ profiles, careClients, shares }, monthAudits] = await Promise.all([
    loadRosterInputs(),
    db
      .select({
        id: monthlyAuditsTable.id,
        clientName: monthlyAuditsTable.clientName,
        clientIdentifier: monthlyAuditsTable.clientIdentifier,
        month: monthlyAuditsTable.month,
        status: monthlyAuditsTable.status,
        signedOffAt: monthlyAuditsTable.signedOffAt,
        signedOffByName: monthlyAuditsTable.signedOffByName,
      })
      .from(monthlyAuditsTable)
      .where(eq(monthlyAuditsTable.month, rawMonth)),
  ]);

  const roster = buildActiveClientRoster(profiles, careClients, shares);
  const coverage = computeMonthlyAuditCoverage(rawMonth, roster, monthAudits);
  res.json({
    ...coverage,
    rosterExplanation:
      "Active clients are reconciled from non-archived Client Profiles and active Client Care Plans using explicit profile links (and matching names where unlinked), excluding archived Client Profiles and archived Client Care Plans (leavers). Audits match exact names/references first, then preferred names, omitted middle names/initials, and common short-name variants when the surname matches uniquely.",
  });
});

async function buildInspectorPackData() {
  const [domains, kloes, allEvidence, allActions, monthlyAudits, { profiles, careClients, shares }, decisions] =
    await Promise.all([
      db.select().from(domainsTable).orderBy(domainsTable.id),
      db.select().from(kloesTable).orderBy(kloesTable.code),
      db.select().from(evidenceTable).orderBy(evidenceTable.createdAt),
      db.select().from(actionsTable).orderBy(actionsTable.createdAt),
      db
        .select({
          id: monthlyAuditsTable.id,
          clientName: monthlyAuditsTable.clientName,
          clientIdentifier: monthlyAuditsTable.clientIdentifier,
          month: monthlyAuditsTable.month,
          status: monthlyAuditsTable.status,
          signedOffAt: monthlyAuditsTable.signedOffAt,
          signedOffByName: monthlyAuditsTable.signedOffByName,
        })
        .from(monthlyAuditsTable),
      loadRosterInputs(),
      loadReviewDecisionSets(),
    ]);

  const evidence = allEvidence.filter((e) => !decisions.archived.evidence.has(e.id));
  const actions = allActions.filter((a) => !decisions.archived.action.has(a.id));
  const ratingResult = buildDashboardRating(kloes, domains, evidence, actions);

  const kloeById = new Map(kloes.map((k) => [k.id, k]));
  const domainById = new Map(domains.map((d) => [d.id, d.name]));

  const roster = buildActiveClientRoster(profiles, careClients, shares);
  const months = Array.from(new Set([currentMonthIso(), ...monthlyAudits.map((a) => a.month)]))
    .sort((a, b) => b.localeCompare(a))
    .slice(0, 12);

  const monthlyAuditCoverage = months.map((month) => {
    const cov = computeMonthlyAuditCoverage(
      month,
      roster,
      monthlyAudits.filter((a) => a.month === month),
    );
    return {
      month: cov.month,
      activeClientCount: cov.activeClientCount,
      auditedCount: cov.auditedCount,
      signedOffCount: cov.signedOffCount,
      inProgressCount: cov.inProgressCount,
      notAuditedCount: cov.notAuditedCount,
    };
  });

  const evidenceCountByDomain = new Map<number, number>();
  for (const e of evidence) {
    const k = kloeById.get(e.kloeId);
    if (k) evidenceCountByDomain.set(k.domainId, (evidenceCountByDomain.get(k.domainId) ?? 0) + 1);
  }

  return {
    organisation: "Unique Homecare Services Ltd",
    exportedAt: new Date().toISOString(),
    exportedDateUk: formatUkDate(new Date()),
    overallRating: ratingResult.overallRating,
    expectedRatingExplanation: ratingResult.explanation,
    domains: ratingResult.domains.map((d) => ({
      id: d.id,
      name: d.name,
      rating: d.rating,
      kloeCount: d.kloeCount,
      ratedCount: d.kloeCount - d.unratedCount,
      evidenceCount: evidenceCountByDomain.get(d.id) ?? 0,
      openActionCount: d.openActionCount,
    })),
    kloes: kloes.map((k) => ({
      id: k.id,
      code: k.code,
      domainName: domainById.get(k.domainId) ?? "",
      question: k.question,
      rating: k.rating ?? "Not Rated",
      notes: k.notes ?? "",
    })),
    evidence: evidence.map((e) => ({
      id: e.id,
      kloeCode: kloeById.get(e.kloeId)?.code ?? "",
      title: e.title,
      evidenceType: e.evidenceType,
      description: e.description ?? "",
      createdDateUk: formatUkDate(e.createdAt),
    })),
    actions: actions.map((a) => ({
      id: a.id,
      kloeCode: kloeById.get(a.kloeId)?.code ?? "",
      title: a.title,
      priority: a.priority,
      status: a.status,
      assignee: a.assignee ?? "",
      dueDateUk: formatUkDate(a.dueDate),
      description: a.description ?? "",
    })),
    monthlyAuditCoverage,
    monthlyAuditChecklist: MONTHLY_AUDIT_TEMPLATE_CHECKS,
  };
}

// GET /api/manager-tools/inspector-pack
router.get("/manager-tools/inspector-pack", async (_req, res): Promise<void> => {
  const pack = await buildInspectorPackData();
  res.json(pack);
});

// GET /api/manager-tools/inspector-pack.csv
router.get("/manager-tools/inspector-pack.csv", async (_req, res): Promise<void> => {
  const pack = await buildInspectorPackData();
  const lines: string[] = [];

  lines.push(toCsvRow(["Organisation", pack.organisation]));
  lines.push(toCsvRow(["Export Date (UK)", pack.exportedDateUk]));
  lines.push(toCsvRow(["Expected Overall Rating", pack.overallRating ?? "Not Rated"]));
  lines.push(toCsvRow(["Rating Summary", pack.expectedRatingExplanation]));
  lines.push("");

  lines.push(toCsvRow(["SECTION: CQC DOMAINS"]));
  lines.push(toCsvRow(["Domain", "Rating", "KLOEs Rated", "Total KLOEs", "Evidence Items", "Open Actions"]));
  for (const d of pack.domains) {
    lines.push(toCsvRow([d.name, d.rating ?? "Not Rated", d.ratedCount, d.kloeCount, d.evidenceCount, d.openActionCount]));
  }
  lines.push("");

  lines.push(toCsvRow(["SECTION: KLOES & RATINGS"]));
  lines.push(toCsvRow(["Code", "Domain", "Rating", "Question", "Notes"]));
  for (const k of pack.kloes) {
    lines.push(toCsvRow([k.code, k.domainName, k.rating, k.question, k.notes]));
  }
  lines.push("");

  lines.push(toCsvRow(["SECTION: ACTIVE EVIDENCE LIBRARY"]));
  lines.push(toCsvRow(["ID", "KLOE", "Type", "Date Added (UK)", "Title", "Description"]));
  for (const e of pack.evidence) {
    lines.push(toCsvRow([e.id, e.kloeCode, e.evidenceType, e.createdDateUk, e.title, e.description]));
  }
  lines.push("");

  lines.push(toCsvRow(["SECTION: ACTIVE ACTION PLAN"]));
  lines.push(toCsvRow(["ID", "KLOE", "Priority", "Status", "Owner", "Due Date (UK)", "Title", "Description"]));
  for (const a of pack.actions) {
    lines.push(toCsvRow([a.id, a.kloeCode, a.priority, a.status, a.assignee, a.dueDateUk, a.title, a.description]));
  }
  lines.push("");

  lines.push(toCsvRow(["SECTION: MONTHLY AUDIT COVERAGE"]));
  lines.push(toCsvRow(["Month", "Active Clients", "Audited", "Signed Off", "In Progress / Draft", "Not Yet Audited"]));
  for (const m of pack.monthlyAuditCoverage) {
    lines.push(toCsvRow([m.month, m.activeClientCount, m.auditedCount, m.signedOffCount, m.inProgressCount, m.notAuditedCount]));
  }

  const filename = `unique-homecare-inspector-pack-${new Date().toISOString().slice(0, 10)}.csv`;
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
  res.send("\uFEFF" + lines.join("\r\n") + "\r\n");
});

// GET /api/manager-tools/monthly-audit-template.csv
router.get("/manager-tools/monthly-audit-template.csv", async (_req, res): Promise<void> => {
  const lines: string[] = [
    toCsvRow(["Organisation", "Unique Homecare Services Ltd"]),
    toCsvRow(["Template Export Date (UK)", formatUkDate(new Date())]),
    toCsvRow(["Client Name", "", "Client Reference / ID", "", "Audit Month (MM/YYYY)", "", "Auditor", "", "Audit Date (DD/MM/YYYY)", ""]),
    "",
    toCsvRow(["Section", "Check Key", "Audit Question", "Result (Pass / Action Needed / N/A)", "Notes", "Action Required", "Owner", "Deadline (DD/MM/YYYY)"]),
  ];
  for (const item of MONTHLY_AUDIT_TEMPLATE_CHECKS) {
    lines.push(toCsvRow([item.section, item.key, item.label, "", "", "", "", ""]));
  }
  lines.push("");
  lines.push(toCsvRow(["Manager Sign-Off Name", "", "Sign-Off Date (DD/MM/YYYY)", "", "Overall Notes", ""]));

  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", 'attachment; filename="unique-homecare-monthly-audit-template.csv"');
  res.send("\uFEFF" + lines.join("\r\n") + "\r\n");
});

export default router;
