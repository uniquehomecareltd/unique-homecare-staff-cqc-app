import { Router, type Request, type Response } from "express";
import { randomUUID } from "node:crypto";
import { and, desc, eq, sql } from "drizzle-orm";
import { db, carePlanPreviewsTable as previews, clientPlansTable as plans, clientsTable, clientAssignmentsTable, usersTable } from "@workspace/db";
import { DraftClientPlanBody, AdvanceCarePlanPreviewBody } from "@workspace/api-zod";
import { openai } from "@workspace/integrations-openai-ai-server";
import { z } from "zod/v4";
import { previewFingerprint, previewInput, previewSystem, previewTree, PREVIEW_LEASE_MS, PREVIEW_OUTPUT_CHARS, PREVIEW_OUTPUT_TOKENS } from "../lib/carePlanPreview";
import { admitPreviewCall, releasePreviewCall } from "../lib/carePlanPreviewAdmission";

const router = Router();
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Preview = typeof previews.$inferSelect;
class PreviewError extends Error {
  constructor(public status: number, public code: string, message: string) { super(message); }
}
function fail(status: number, code: string, message: string): never { throw new PreviewError(status, code, message); }
const id = (value: unknown) => typeof value === "string" && /^[1-9]\d*$/.test(value) && Number.isSafeInteger(Number(value)) ? Number(value) : fail(400, "INVALID_ID", "Invalid client ID.");
async function authority(tx: Tx, userId: string, clientId: number, planId: number, fingerprint?: string) {
  const [user] = await tx.select().from(usersTable).where(eq(usersTable.id, userId)).for("share");
  if (!user) fail(403, "ACCESS_REVOKED", "Account unavailable.");
  const [client] = await tx.select({ id: clientsTable.id }).from(clientsTable).where(eq(clientsTable.id, clientId)).for("share");
  if (!client) fail(404, "ACCESS_REVOKED", "Client unavailable.");
  if (user.role !== "admin") {
    const [assigned] = await tx.select().from(clientAssignmentsTable).where(and(eq(clientAssignmentsTable.clientId, clientId), eq(clientAssignmentsTable.staffId, userId))).for("share");
    if (!assigned) fail(404, "ACCESS_REVOKED", "Client unavailable.");
  }
  const [plan] = await tx.select().from(plans).where(and(eq(plans.id, planId), eq(plans.clientId, clientId))).for("share");
  if (!plan) fail(409, "SOURCE_INVALIDATED", "The selected plan is no longer available. No preview is released.");
  if (plan.malwareStatus !== "clean") fail(423, "SOURCE_QUARANTINED", "The selected plan is quarantined. No preview is released.");
  if (fingerprint && previewFingerprint(plan) !== fingerprint) fail(409, "SOURCE_INVALIDATED", "The selected plan changed. Generate a new preview; no old evidence is released.");
  return plan;
}
function view(job: Preview, plan: typeof plans.$inferSelect) {
  const interrupted = job.status === "running" && (!job.leaseUntil || job.leaseUntil.getTime() <= Date.now());
  return {
    id: job.id, planId: job.planId, question: job.question,
    status: interrupted ? "retry_required" : job.status,
    completedSteps: job.outputs.length, totalSteps: job.totalSteps,
    diagnostic: interrupted ? "INTERRUPTED" : job.diagnostic,
    retryAfterMs: job.status === "running" && !interrupted ? Math.max(500, job.leaseUntil!.getTime() - Date.now()) : 0,
    text: job.status === "ready" ? job.outputs.at(-1)! : null,
    sourceFile: plan.fileName, sourceDate: plan.planDate ?? plan.uploadedAt.toISOString().slice(0, 10),
  };
}
function endpoint(fn: (req: Request, res: Response, userId: string, clientId: number) => Promise<void>) {
  return async (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "private, no-store");
    try {
      if (!req.isAuthenticated()) fail(401, "SIGN_IN_REQUIRED", "Sign in required.");
      await fn(req, res, req.user!.id, id(req.params.id));
    } catch (e) {
      if (e instanceof PreviewError) { res.status(e.status).json({ error: e.message, code: e.code }); return; }
      // Never log provider exceptions, SQL bindings, prompts or clinical output.
      req.log?.warn({ code: "PREVIEW_STORAGE_UNAVAILABLE" }, "Preview checkpoint unavailable");
      res.status(503).json({ error: "Preview checkpoint unavailable. Check saved progress before retrying.", code: "PREVIEW_STORAGE_UNAVAILABLE" });
    }
  };
}
router.post("/clients/:id/draft", endpoint(async (req, res, userId, clientId) => {
  const parsed = DraftClientPlanBody.safeParse(req.body);
  if (!parsed.success || !parsed.data.question.trim() || parsed.data.acknowledged !== true) fail(400, "CONSENT_REQUIRED", "Select a plan, enter a question and acknowledge confidential AI processing.");
  const input = parsed.data;
  const result = await db.transaction(async (tx) => {
    // Serialize creation/rate limits across instances, without holding a lock during AI.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${userId}))`);
    const plan = await authority(tx, userId, clientId, input.planId);
    const [existing] = await tx.select().from(previews).where(eq(previews.id, input.requestId));
    if (existing) {
      if (existing.userId !== userId || existing.clientId !== clientId || existing.planId !== input.planId || existing.question !== input.question || existing.fingerprint !== previewFingerprint(plan))
        fail(409, "REQUEST_CONFLICT", "This preview request does not match the selected source and question.");
      return view(existing, plan);
    }
    const recent = await tx.select({ count: sql<number>`count(*)::int` }).from(previews)
      .where(and(eq(previews.userId, userId), sql`${previews.createdAt} > now() - interval '10 minutes'`));
    if (recent[0].count >= 10) fail(429, "RATE_LIMIT", "Preview creation limit reached. Resume saved progress or try later.");
    let totalSteps: number;
    try { totalSteps = previewTree(plan.extractedText, input.question).nodes.length; }
    catch { fail(413, "SOURCE_CAPACITY", "The complete source exceeds the supported preview budget or has no extracted text. Nothing was sent to AI."); }
    const [job] = await tx.insert(previews).values({
      id: input.requestId, clientId, planId: plan.id, userId, question: input.question,
      fingerprint: previewFingerprint(plan), totalSteps: totalSteps!,
    }).returning();
    return view(job, plan);
  });
  res.json(result);
}));
router.get("/clients/:id/draft", endpoint(async (req, res, userId, clientId) => {
  const planId = id(req.query.planId);
  const result = await db.transaction(async (tx) => {
    const plan = await authority(tx, userId, clientId, planId);
    const [job] = await tx.select().from(previews).where(and(eq(previews.userId, userId), eq(previews.clientId, clientId), eq(previews.planId, planId))).orderBy(desc(previews.createdAt)).limit(1);
    if (!job) return null;
    await authority(tx, userId, clientId, planId, job.fingerprint);
    return view(job, plan);
  });
  res.json({ preview: result });
}));
router.post("/clients/:id/draft/:previewId/step", endpoint(async (req, res, userId, clientId) => {
  const parsed = AdvanceCarePlanPreviewBody.safeParse(req.body);
  if (!parsed.success || parsed.data.acknowledged !== true || !z.uuid().safeParse(req.params.previewId).success)
    fail(400, "CONSENT_REQUIRED", "Acknowledge confidential processing to continue.");
  const input = parsed.data;
  const jobId = req.params.previewId as string;
  const claim = await db.transaction(async (tx) => {
    const [job] = await tx.select().from(previews).where(and(eq(previews.id, jobId), eq(previews.userId, userId), eq(previews.clientId, clientId))).for("update");
    if (!job) fail(404, "PREVIEW_NOT_FOUND", "Preview not found.");
    const plan = await authority(tx, userId, clientId, job.planId, job.fingerprint);
    const current = view(job, plan);
    if (current.status === "ready" || current.status === "running") return { current };
    // Step number prevents late/replayed HTTP requests advancing a different node.
    if (input.completedSteps !== job.outputs.length) return { current };
    if (current.status === "retry_required" && input.retry !== true) return { current };
    const payload = previewInput(plan.extractedText, job.question, job.outputs);
    const token = randomUUID();
    const denied = await admitPreviewCall(tx, { token, userId, previewId: jobId, step: job.outputs.length });
    if (denied) {
      res.setHeader("Retry-After", denied === "PROVIDER_CONCURRENCY_LIMIT" ? "45" : "600");
      fail(429, denied, denied === "PROVIDER_CONCURRENCY_LIMIT"
        ? "Five preview calls are already in progress. Saved checkpoints are preserved; check progress and try again shortly."
        : "AI attempt limit reached (three attempts per unfinished step and thirty per account in ten minutes). Saved checkpoints are preserved; retry after the attempt window.");
    }
    await tx.update(previews).set({ status: "running", leaseToken: token, leaseUntil: sql`clock_timestamp() + ${PREVIEW_LEASE_MS} * interval '1 millisecond'`, diagnostic: null }).where(eq(previews.id, jobId));
    return { job, plan, token, payload };
  });
  if ("current" in claim) { res.json(claim.current); return; }
  let output: string | undefined;
  let diagnostic: string | null = null;
  try {
    const completion = await openai.chat.completions.create({
      model: "gpt-5.6-luna", max_completion_tokens: PREVIEW_OUTPUT_TOKENS, reasoning_effort: "low",
      messages: [{ role: "system", content: previewSystem }, { role: "user", content: claim.payload.content }],
    }, { timeout: 20_000, maxRetries: 0 });
    const choice = completion.choices[0];
    const text = choice?.message?.content?.trim();
    if (choice?.finish_reason !== "stop" || choice.message.refusal || !text) diagnostic = "INCOMPLETE_OUTPUT";
    else if (text.includes("EVIDENCE_CAPACITY_EXCEEDED") || text.length > PREVIEW_OUTPUT_CHARS || Buffer.byteLength(JSON.stringify(text), "utf8") > 48_000) diagnostic = "OUTPUT_CAPACITY";
    else output = text;
  } catch (e) {
    if ((e as { code?: string }).code === "AI_DISABLED") diagnostic = null;
    else {
      const status = (e as { status?: number }).status;
      diagnostic = status === 429 ? "PROVIDER_RATE_LIMIT" : status === 413 ? "PROVIDER_CAPACITY" : "PROVIDER_INTERRUPTED";
    }
  } finally {
    // The remote call settled even if authority was revoked during processing.
    // If storage is unavailable, leave the conservative lease to expire.
    await releasePreviewCall(claim.token).catch(() => {
      req.log?.warn({ code: "PREVIEW_ADMISSION_RELEASE_UNAVAILABLE" }, "Preview admission release unavailable");
    });
  }
  const result = await db.transaction(async (tx) => {
    const [job] = await tx.select().from(previews).where(and(eq(previews.id, jobId), eq(previews.userId, userId))).for("update");
    if (!job) fail(404, "PREVIEW_NOT_FOUND", "Preview no longer available.");
    const plan = await authority(tx, userId, clientId, job.planId, job.fingerprint);
    if (job.leaseToken !== claim.token) return view(job, plan);
    const outputs = output ? [...job.outputs, output] : job.outputs;
    const [saved] = await tx.update(previews).set({
      outputs, status: output ? outputs.length === job.totalSteps ? "ready" : "pending" : diagnostic ? "retry_required" : "pending",
      diagnostic, leaseToken: null, leaseUntil: null,
    }).where(eq(previews.id, jobId)).returning();
    return view(saved, plan);
  });
  res.json(result);
}));
export default router;