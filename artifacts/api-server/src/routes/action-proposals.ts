import { createHash } from "node:crypto";
import { Router, type IRouter } from "express";
import { and, eq, notInArray } from "drizzle-orm";
import { db, actionProposalsTable, auditFindingsTable, actionsTable, kloesTable,
  kloeQuestionsTable, questionnaireAnswersTable, questionnairesTable, serviceReviewsTable } from "@workspace/db";
import { DecideActionProposalBody } from "@workspace/api-zod";
import { managerOnly, managerTransaction } from "../middlewares/managerOnly";
import { serviceSnapshot, SERVICE_CONSENT_VERSION } from "../lib/serviceReview";

const router: IRouter = Router();
router.use("/action-proposals", managerOnly);
const digest = (v: unknown) => createHash("sha256").update(JSON.stringify(v)).digest("hex");
type Source = { sourceKey: string; sourceLabel: string; sourceHref: string; sourceRefs: string[];
  kloeId: number; title: string; description: string; sourceHash: string;
  auditFindingId?: number; serviceFingerprint?: string };
type Review = Pick<typeof serviceReviewsTable.$inferSelect,
  "enabled" | "consentVersion" | "status" | "fingerprint" | "findings" | "included">;
type Snapshot = Pick<Awaited<ReturnType<typeof serviceSnapshot>>, "fingerprint" | "inventory">;
type Question = Pick<typeof kloeQuestionsTable.$inferSelect, "id" | "kloeId" | "questionText">;

export function currentReviewSources(active: Review, snapshot: Snapshot, questions: Question[]): Source[] {
  if (!active.enabled || active.consentVersion !== SERVICE_CONSENT_VERSION ||
      active.status !== "ready" || !active.fingerprint ||
      snapshot.fingerprint !== active.fingerprint) return [];
  const found: Source[] = [];
  for (const finding of active.findings) {
    if (finding.type !== "missing_evidence" && finding.type !== "possible_discrepancy") continue;
    if (!finding.kloeQuestionId || !finding.sourceRefs.length ||
        !finding.sourceRefs.every(ref => active.included.some(s => s.ref === ref &&
          snapshot.inventory.some(current => current.ref === ref && current.hash === s.hash)))) continue;
    const question = questions.find(q => q.id === finding.kloeQuestionId);
    if (!question) continue;
    found.push({ sourceKey: `service-review:${finding.type}:${question.id}:${digest([...finding.sourceRefs].sort())}`,
      sourceHash: digest([active.fingerprint, finding]), serviceFingerprint: active.fingerprint,
      sourceLabel: `Current whole-service review: ${finding.type.replace("_", " ")}`,
      sourceHref: "/service-review", sourceRefs: finding.sourceRefs,
      kloeId: question.kloeId, title: finding.type === "missing_evidence" ?
        `Investigate missing evidence for ${question.questionText.slice(0, 110)}` :
        `Investigate discrepancy for ${question.questionText.slice(0, 110)}`,
      description: finding.summary });
  }
  return found;
}

async function sources(): Promise<Source[]> {
  const [findings, existingActions, answers, questions, assessments, review] = await Promise.all([
    db.select().from(auditFindingsTable), db.select().from(actionsTable),
    db.select().from(questionnaireAnswersTable), db.select().from(kloeQuestionsTable),
    db.select().from(questionnairesTable), db.select().from(serviceReviewsTable).where(eq(serviceReviewsTable.id, 1)),
  ]);
  const linked = new Set(existingActions.map(a => a.auditFindingId));
  const alreadyTracked = (kloeId: number, description: string) =>
    existingActions.some(a => a.kloeId === kloeId &&
      (a.description?.trim() === description.trim() || a.title.trim() === description.trim()));
  const found: Source[] = [];
  for (const f of findings) {
    if (f.aiSuggestion || f.findingType !== "gap" || linked.has(f.id) || alreadyTracked(f.kloeId, f.detail)) continue;
    const payload = [f.id, f.kloeId, f.title, f.detail, f.findingType, f.documentId, f.evidenceId, f.updatedAt];
    found.push({ sourceKey: `audit-finding:${f.id}`, sourceHash: digest(payload),
      sourceLabel: `Inspection finding: ${f.title}`, sourceHref: `/audits?inspection=${f.auditId}`,
      sourceRefs: [`audit-finding:${f.id}`], auditFindingId: f.id,
      kloeId: f.kloeId, title: `Address: ${f.title}`, description: f.detail });
  }
  for (const answer of answers) {
    if (!answer.actionsRequired?.trim()) continue;
    const question = questions.find(q => q.id === answer.questionId);
    const assessment = assessments.find(a => a.id === answer.questionnaireId);
    if (!question || !assessment || assessment.kloeId !== question.kloeId ||
        alreadyTracked(question.kloeId, answer.actionsRequired)) continue;
    const payload = [answer.id, question.kloeId, answer.actionsRequired, answer.updatedAt];
    found.push({ sourceKey: `assessment-answer:${answer.id}`, sourceHash: digest(payload),
      sourceLabel: `Self-assessment action required: question ${question.id}`,
      sourceHref: `/questionnaires/${answer.questionnaireId}`, sourceRefs: [`answer:${answer.id}`],
      kloeId: question.kloeId, title: `Follow up self-assessment question ${question.id}`,
      description: answer.actionsRequired.trim() });
  }
  const active = review[0];
  if (active?.enabled && active.consentVersion === SERVICE_CONSENT_VERSION &&
      active.status === "ready" && active.fingerprint) {
    const snapshot = await serviceSnapshot();
    found.push(...currentReviewSources(active, snapshot, questions)
      .filter(s => !alreadyTracked(s.kloeId, s.description)));
  }
  return found;
}
type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
async function refresh(tx: Transaction) {
  const current = await sources();
  const keys = new Set(current.map(c => c.sourceKey));
  const previous = await tx.select().from(actionProposalsTable);
  for (const row of previous) {
    if (row.status === "proposed" && (!keys.has(row.sourceKey) ||
      current.find(c => c.sourceKey === row.sourceKey)?.sourceHash !== row.sourceHash))
      await tx.update(actionProposalsTable).set({ status: "stale" })
        .where(and(eq(actionProposalsTable.id, row.id), eq(actionProposalsTable.status, "proposed")));
  }
  for (const source of current) {
    const prev = previous.find(p => p.sourceKey === source.sourceKey);
    if (prev?.status === "dismissed" || prev?.status === "accepted") continue;
    await tx.insert(actionProposalsTable).values({ ...source, status: "proposed" })
      .onConflictDoUpdate({ target: actionProposalsTable.sourceKey, set: {
        ...source, status: "proposed",
      }, setWhere: notInArray(actionProposalsTable.status, ["accepted", "dismissed"]) });
  }
}
async function view() {
  const [rows, kloes] = await Promise.all([
    db.select().from(actionProposalsTable).orderBy(actionProposalsTable.id),
    db.select({ id: kloesTable.id, code: kloesTable.code }).from(kloesTable),
  ]);
  return rows.map(({ auditFindingId: _a, serviceFingerprint: _s, ...r }) => ({
    ...r, kloeCode: kloes.find(k => k.id === r.kloeId)?.code ?? "",
    createdAt: r.createdAt.toISOString(), updatedAt: r.updatedAt.toISOString(),
  }));
}
router.get("/action-proposals", async (req, res): Promise<void> => {
  const result = await managerTransaction(req, res, tx => refresh(tx));
  if (!result) return;
  res.json(await view());
});
router.post("/action-proposals/:id/decision", async (req, res): Promise<void> => {
  const id = Number(req.params.id);
  const parsed = DecideActionProposalBody.safeParse(req.body);
  if (!Number.isSafeInteger(id) || id < 1 || !parsed.success ||
    Object.keys(req.body ?? {}).some(k => !["decision", "sourceHash", "title", "description", "assignee", "dueDate", "priority"].includes(k))) {
    res.status(400).json({ error: "Invalid proposal decision." }); return;
  }
  const decision = parsed.data;
  if (decision.decision === "accept" && (!decision.title?.trim() || !decision.assignee?.trim() || !decision.dueDate)) {
    res.status(400).json({ error: "Confirm the action title, owner and deadline before approval." }); return;
  }
  // Read and confirm sources before the transaction, and again inside the locked transaction.
  const current = (await sources());
  const result = await managerTransaction(req, res, async tx => {
    const [p] = await tx.select().from(actionProposalsTable).where(eq(actionProposalsTable.id, id)).for("update");
    const live = current.find(c => c.sourceKey === p?.sourceKey);
    if (!p || p.status !== "proposed" || !live || p.sourceHash !== live.sourceHash ||
        p.sourceHash !== decision.sourceHash) return null;
    if (p.auditFindingId) {
      const [finding] = await tx.select().from(auditFindingsTable)
        .where(eq(auditFindingsTable.id, p.auditFindingId)).for("update");
      if (!finding || finding.aiSuggestion || finding.findingType !== "gap" || digest([finding.id, finding.kloeId, finding.title, finding.detail,
        finding.findingType,
        finding.documentId, finding.evidenceId, finding.updatedAt]) !== p.sourceHash) return null;
      const [linked] = await tx.select({ id: actionsTable.id }).from(actionsTable)
        .where(eq(actionsTable.auditFindingId, p.auditFindingId));
      if (linked) return null;
    }
    if (p.serviceFingerprint) {
      const [review] = await tx.select().from(serviceReviewsTable)
        .where(eq(serviceReviewsTable.id, 1)).for("update");
      if (!review?.enabled || review.consentVersion !== SERVICE_CONSENT_VERSION ||
        review.status !== "ready" || review.fingerprint !== p.serviceFingerprint) return null;
    }
    if (decision.decision === "dismiss") {
      return (await tx.update(actionProposalsTable).set({ status: "dismissed" })
        .where(eq(actionProposalsTable.id, id)).returning())[0];
    }
    const [action] = await tx.insert(actionsTable).values({
      kloeId: p.kloeId, auditFindingId: p.auditFindingId,
      title: decision.title!.trim(), description: decision.description?.trim() || p.description,
      assignee: decision.assignee!.trim(), dueDate: decision.dueDate!,
      priority: decision.priority ?? "Medium", status: "Not Started",
    }).returning();
    return (await tx.update(actionProposalsTable).set({ status: "accepted", actionId: action.id })
      .where(eq(actionProposalsTable.id, id)).returning())[0];
  });
  if (!result) return;
  if (!result.value) { res.status(409).json({ error: "Proposal is stale or already decided. Refresh before approval." }); return; }
  res.json((await view()).find(p => p.id === id));
});
export default router;