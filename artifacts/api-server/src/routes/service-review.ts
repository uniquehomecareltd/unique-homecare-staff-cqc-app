import { Router, type IRouter } from "express";
import { and, eq } from "drizzle-orm";
import { z } from "zod/v4";
import { db, serviceReviewsTable, usersTable, evidenceTable, kloeQuestionsTable,
  kloesTable, type ServiceFinding } from "@workspace/db";
import { GetServiceReviewResponse, UpdateServiceReviewBody, UpdateServiceReviewResponse,
  RetryServiceReviewBody, RetryServiceReviewResponse } from "@workspace/api-zod";
import { managerOnly, managerTransaction } from "../middlewares/managerOnly";
import { advanceServiceReview, serviceSnapshot, SERVICE_CONSENT_VERSION } from "../lib/serviceReview";
import { lookupServiceUpload, scanServiceFile } from "../lib/serviceFileScanning";
import { emptyServiceProgress, isServiceReviewBackgroundEnabled, kickServiceReviewWorker,
  planServiceProgress } from "../lib/serviceReviewAdvance";
import { initialNodes, SERVICE_MAX_ATTEMPTS, synthesisPlan } from "../lib/serviceReviewModel";

const router: IRouter = Router();
router.use("/service-review", managerOnly);

async function triggerServiceReview(requesterId: string) {
  if (isServiceReviewBackgroundEnabled()) {
    kickServiceReviewWorker(requesterId);
  } else {
    await advanceServiceReview(requesterId);
  }
}

async function view() {
  const [review] = await db.select().from(serviceReviewsTable).where(eq(serviceReviewsTable.id, 1));
  const emptySource = {
    error: null, inventory: [], excluded: [], fingerprint: "", batches: [], pieces: [],
    criteria: [], kloes: [],
  } as unknown as Awaited<ReturnType<typeof serviceSnapshot>>;
  const source = await serviceSnapshot()
    .catch(e => ({ ...emptySource, error: (e as Error).message }));
  const current = !!review?.enabled && review.consentVersion === SERVICE_CONSENT_VERSION &&
    review.status === "ready" && review.fingerprint === source.fingerprint && !source.error;
  const matching = review?.fingerprint === source.fingerprint;
  const progressPlan = planServiceProgress(review, source);
  const evidenceCompleted = current ? progressPlan.evidenceCompleted
    : (review?.enabled && review.consentVersion === SERVICE_CONSENT_VERSION ? progressPlan.evidenceCompleted : 0);
  const evidencePasses = current ? progressPlan.evidencePasses
    : (review?.enabled && review.consentVersion === SERVICE_CONSENT_VERSION && !source.error
      ? progressPlan.evidencePasses : source.batches.length);
  const synthesisCompleted = matching ? review!.synthesisPasses : 0;
  let totalPasses: number | null = current ? evidenceCompleted + synthesisCompleted : null;
  if (matching && progressPlan.remainingBatches.length === 0 && !source.error && !current) {
    try {
      if (synthesisPlan(review!.intermediate, review!.synthesisNodes ?? initialNodes(review!.intermediate),
        source.criteria, source.inventory).kind === "final")
        totalPasses = evidenceCompleted + synthesisCompleted + 1;
    } catch { /* Capacity error is persisted by advance; inventory stays visible. */ }
  }
  return {
    enabled: !!review?.enabled, version: review?.version ?? 0,
    consentVersion: review?.consentVersion ?? 0, requiredConsentVersion: SERVICE_CONSENT_VERSION,
    status: !review?.enabled ? "off" : review.consentVersion !== SERVICE_CONSENT_VERSION ? "needs_consent" : review.status,
    error: review?.error ?? source.error ?? null, current,
    progress: evidenceCompleted + synthesisCompleted,
    totalPasses, evidencePasses, evidenceCompleted, synthesisCompleted,
    retryAvailableAt: matching && review?.enabled && review.consentVersion === SERVICE_CONSENT_VERSION
      ? review.retryAvailableAt?.toISOString() ?? null : null,
    fingerprint: current ? review?.fingerprint ?? null : null,
    completedAt: current ? review?.completedAt?.toISOString() ?? null : null,
    findings: current ? review?.findings ?? [] : [],
    kloeReport: source.kloes.map(kloe => ({
      kloeId: kloe.id, code: kloe.code, title: kloe.title, rating: kloe.rating,
      questionCount: kloe.questionCount,
      findings: current ? (review?.findings ?? []).filter(finding =>
        finding.kloeQuestionId !== null &&
        source.criteria.find(question => question.id === finding.kloeQuestionId)?.kloeId === kloe.id) : [],
    })),
    generalFindings: current ? (review?.findings ?? []).filter(finding => finding.kloeQuestionId === null) : [],
    included: current ? review?.included ?? [] : [],
    inventory: source.inventory, excluded: source.excluded,
    acknowledgedAt: review?.acknowledgedAt?.toISOString() ?? null,
  };
}
router.get("/service-review", async (req, res): Promise<void> => {
  await triggerServiceReview(req.user!.id);
  res.json(GetServiceReviewResponse.parse(await view()));
});
router.put("/service-review", async (req, res): Promise<void> => {
  const parsed = UpdateServiceReviewBody.safeParse(req.body);
  if (!parsed.success || Object.keys(req.body ?? {}).some(k => !["enabled", "acknowledged", "version"].includes(k))) {
    res.status(400).json({ error: "Invalid service review settings." }); return;
  }
  const { enabled, acknowledged, version } = parsed.data;
  if (enabled && !acknowledged) {
    res.status(400).json({ error: "Explicit whole-service AI processing consent is required." }); return;
  }
  const result = await managerTransaction(req, res, async tx => {
    const [existing] = await tx.select().from(serviceReviewsTable).where(eq(serviceReviewsTable.id, 1)).for("update");
    if ((existing?.version ?? 0) !== version) return false;
    const values = { enabled: enabled ? 1 : 0, version: version + 1,
      consentVersion: enabled ? SERVICE_CONSENT_VERSION : existing?.consentVersion ?? 0,
      acknowledgedAt: enabled ? new Date() : existing?.acknowledgedAt ?? null,
      acknowledgedBy: enabled ? req.user!.id : existing?.acknowledgedBy ?? null,
      status: enabled ? "pending" : "off", fingerprint: null, ...emptyServiceProgress,
      error: null, leaseToken: null, leaseUntil: null };
    if (existing) await tx.update(serviceReviewsTable).set(values).where(eq(serviceReviewsTable.id, 1));
    else await tx.insert(serviceReviewsTable).values({ id: 1, ...values });
    return true;
  });
  if (!result) return;
  if (!result.value) { res.status(409).json({ error: "Settings changed. Refresh and try again." }); return; }
  if (enabled) await triggerServiceReview(req.user!.id);
  res.json(UpdateServiceReviewResponse.parse(await view()));
});
router.post("/service-review/retry", async (req, res): Promise<void> => {
  const parsed = RetryServiceReviewBody.safeParse(req.body);
  if (!parsed.success || Object.keys(req.body ?? {}).some(k => k !== "version")) {
    res.status(400).json({ error: "The current review version is required. Refresh and try again." }); return;
  }
  const source = await serviceSnapshot();
  const result = await managerTransaction(req, res, async tx => {
    const [row] = await tx.select().from(serviceReviewsTable).where(eq(serviceReviewsTable.id, 1)).for("update");
    if (!row || row.version !== parsed.data.version)
      return { error: "Review changed. Refresh before explicitly retrying. Completed work was not reset." };
    if (!row.enabled || row.consentVersion !== SERVICE_CONSENT_VERSION)
      return { error: "Current manager consent is required before retrying." };
    if (row.leaseUntil && row.leaseUntil > new Date())
      return { error: "The current AI pass is still active. Completed work was not reset." };
    const [owner] = await tx.select({ role: usersTable.role }).from(usersTable)
      .where(eq(usersTable.id, row.acknowledgedBy!));
    if (owner?.role !== "admin") return { error: "Consent authority has expired. Renew manager consent before reviewing." };
    const sameFingerprint = row.fingerprint === source.fingerprint;
    const resume = sameFingerprint && row.status !== "ready";
    const preserveUnchanged = !sameFingerprint && row.status !== "ready";
    const exhausted = resume && row.stepAttempts >= SERVICE_MAX_ATTEMPTS;
    if (exhausted && (!row.retryAvailableAt || row.retryAvailableAt > new Date()))
      return { error: row.retryAvailableAt
        ? `This pass reached its three-attempt limit. Explicit retry is available at ${row.retryAvailableAt.toISOString()}. Completed work was not reset.`
        : "Retry cooldown is unavailable. Refresh before retrying. Completed work was not reset.",
        retryAvailableAt: row.retryAvailableAt?.toISOString() ?? null };
    if (resume && row.status !== "failed" && !row.leaseToken)
      return { error: "Review is active. Completed work was not reset." };
    const resetPatch = resume
      ? (exhausted ? { stepAttempts: 0, retryAvailableAt: null } : {})
      : preserveUnchanged
        ? { synthesisNodes: null, synthesisPasses: 0, stepAttempts: 0, retryAvailableAt: null,
          findings: [], completedAt: null, fingerprint: null }
        : { ...emptyServiceProgress, fingerprint: null };
    await tx.update(serviceReviewsTable).set({ status: "pending", error: null,
      ...resetPatch,
      leaseToken: null, leaseUntil: null, version: row.version + 1 })
      .where(and(eq(serviceReviewsTable.id, 1), eq(serviceReviewsTable.version, row.version)));
    return { error: null };
  });
  if (!result) return;
  if (result.value.error) { res.status(409).json(result.value); return; }
  await triggerServiceReview(req.user!.id);
  res.json(RetryServiceReviewResponse.parse(await view()));
});
router.post("/service-review/scan/:ref", async (req, res): Promise<void> => {
  const raw = Array.isArray(req.params.ref) ? req.params.ref[0] : req.params.ref;
  const file = await lookupServiceUpload(raw);
  if (!file) { res.status(404).json({ error: "Upload does not exist." }); return; }
  try {
    await scanServiceFile(file);
    res.json({ ok: true });
  } catch (e) { res.status(422).json({ error: (e as Error).message }); }
});
router.post("/service-review/evidence-drafts", async (req, res): Promise<void> => {
  const input = z.object({
    fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
    findingIndex: z.number().int().min(0).max(59),
    title: z.string().trim().min(1).max(200),
    description: z.string().max(5000),
  }).strict().safeParse(req.body);
  if (!input.success) { res.status(400).json({ error: "Invalid evidence-link draft." }); return; }

  const result = await managerTransaction(req, res, async tx => {
    const [review] = await tx.select().from(serviceReviewsTable)
      .where(eq(serviceReviewsTable.id, 1)).for("update");
    const source = await serviceSnapshot(tx);
    const finding: ServiceFinding | undefined = review?.findings[input.data.findingIndex];
    const currentRefs = new Set(source.inventory.map(item => item.ref));
    const sourceRefs = finding?.sourceRefs.filter(ref => !ref.startsWith("kloe:") && !ref.startsWith("kloe-area:")) ?? [];
    const eligible = !!review?.enabled && review.consentVersion === SERVICE_CONSENT_VERSION &&
      review.status === "ready" && review.fingerprint === input.data.fingerprint &&
      source.fingerprint === review.fingerprint && finding?.kloeQuestionId !== null &&
      finding?.type !== "missing_evidence" && sourceRefs.length > 0 &&
      sourceRefs.every(ref => currentRefs.has(ref)) &&
      sourceRefs.every(ref => review.included.some(item => item.ref === ref &&
        source.inventory.some(current => current.ref === ref && current.hash === item.hash)));
    if (!eligible || !finding?.kloeQuestionId) return null;
    const [question] = await tx.select({ kloeId: kloeQuestionsTable.kloeId })
      .from(kloeQuestionsTable).where(eq(kloeQuestionsTable.id, finding.kloeQuestionId));
    if (!question) return null;
    const sources = source.inventory.filter(item => sourceRefs.includes(item.ref));
    const description = [
      input.data.description.trim(),
      "",
      "Manager-created evidence link. Verify each source before relying on it; this record does not approve a rating or sign off a KLOE.",
      ...sources.map(item => `- ${item.label} (${item.ref}) — ${item.href}`),
    ].filter(Boolean).join("\n");
    const [created] = await tx.insert(evidenceTable).values({
      kloeId: question.kloeId,
      title: input.data.title,
      description,
      evidenceType: "Other",
    }).returning();
    const [kloe] = await tx.select({ code: kloesTable.code }).from(kloesTable)
      .where(eq(kloesTable.id, created.kloeId));
    return { ...created, kloeCode: kloe?.code ?? "",
      createdAt: created.createdAt.toISOString(), updatedAt: created.updatedAt.toISOString() };
  });
  if (!result) return;
  if (!result.value) { res.status(409).json({ error: "The review or one of its sources is no longer current. Refresh before saving." }); return; }
  res.status(201).json(result.value);
});
export default router;