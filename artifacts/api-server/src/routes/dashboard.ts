import { Router, type IRouter } from "express";
import { sql } from "drizzle-orm";
import { db, domainsTable, kloesTable, actionsTable, auditsTable, evidenceTable } from "@workspace/db";
import { managerOnly } from "../middlewares/managerOnly";
import { buildDashboardRating } from "../lib/dashboardRating";
import { loadReviewDecisionSets } from "../lib/dataReview";

const router: IRouter = Router();

router.get("/dashboard/summary", managerOnly, async (_req, res): Promise<void> => {
  const [domains, kloes, allActions, allEvidence, allAudits, decisions] = await Promise.all([
    db.select().from(domainsTable).orderBy(domainsTable.id),
    db.select().from(kloesTable),
    db.select().from(actionsTable),
    db.select({ id: evidenceTable.id, kloeId: evidenceTable.kloeId }).from(evidenceTable),
    db.select().from(auditsTable).orderBy(sql`${auditsTable.auditDate} DESC`),
    loadReviewDecisionSets(),
  ]);
  const actions = allActions.filter((a) => !decisions.archived.action.has(a.id));
  const evidence = allEvidence.filter((e) => !decisions.archived.evidence.has(e.id));
  const today = new Date().toISOString().split("T")[0];
  const ratingResult = buildDashboardRating(kloes, domains, evidence, actions);

  const totalKloes = kloes.length;

  const overdueActionsCount = actions.filter(
    (a) => a.status !== "Completed" && a.dueDate != null && a.dueDate < today
  ).length;

  const recentAuditsRaw = allAudits
    .filter((a) => !decisions.archived.audit.has(a.id))
    .slice(0, 3);

  const recentAudits = recentAuditsRaw.map((a) => ({
    ...a,
    createdAt: a.createdAt.toISOString(),
    updatedAt: a.updatedAt.toISOString(),
  }));

  res.json({
    overallRating: ratingResult.overallRating,
    expectedRatingExplanation: ratingResult.explanation,
    domains: ratingResult.domains,
    totalKloes,
    ratedKloes: ratingResult.ratedKloes,
    outstandingCount: ratingResult.outstandingCount,
    goodCount: ratingResult.goodCount,
    requiresImprovementCount: ratingResult.requiresImprovementCount,
    inadequateCount: ratingResult.inadequateCount,
    openActionsCount: ratingResult.openActionsCount,
    overdueActionsCount,
    recentAudits,
  });
});

router.get("/dashboard/actions-overview", async (_req, res): Promise<void> => {
  const [allActions, decisions] = await Promise.all([
    db.select().from(actionsTable),
    loadReviewDecisionSets(),
  ]);
  const actions = allActions.filter((a) => !decisions.archived.action.has(a.id));
  const today = new Date().toISOString().split("T")[0];

  const total = actions.length;
  const notStarted = actions.filter((a) => a.status === "Not Started").length;
  const inProgress = actions.filter((a) => a.status === "In Progress").length;
  const completed = actions.filter((a) => a.status === "Completed").length;
  const overdue = actions.filter(
    (a) => a.status !== "Completed" && a.dueDate != null && a.dueDate < today
  ).length;

  const priorities = ["High", "Medium", "Low"];
  const byPriority = priorities.map((priority) => ({
    priority,
    count: actions.filter((a) => a.priority === priority).length,
  }));

  res.json({ total, notStarted, inProgress, completed, overdue, byPriority });
});

export default router;
