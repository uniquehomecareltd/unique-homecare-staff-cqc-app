import { Router, type IRouter, type Request, type Response, type NextFunction } from "express";
import multer from "multer";
import { db, clientsTable, clientAssignmentsTable, clientPlansTable, clientProfileSharesTable, clientProfilesTable, clientSourceDocumentsTable, usersTable } from "@workspace/db";
import { CreateCareClientBody, UpdateCareClientBody, AssignClientStaffBody, GetCareClientLinkedProfileResponse } from "@workspace/api-zod";
import carePlanPreviews from "./care-plan-previews";
import { managerOnly } from "../middlewares/managerOnly";
import { reconcileCareClient, reconcileProfile } from "../lib/clientCrossCheck";
import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import { createHash } from "node:crypto";
import { z } from "zod/v4";
import { CarePlanFileError, MAX_CARE_PLAN_BYTES, checkCarePlanFile, newPlanKey, removePlan, savePlan } from "../lib/carePlanFiles";
import { planScanAvailable, queueStuckScans, readBoundedBytes, readPlanBytes, startPlanScan } from "../lib/carePlanScanning";
import { sourceFile } from "../lib/clientSourceDocuments";
import { managerTransaction } from "../middlewares/managerOnly";
import { sourceMalwareScanner } from "../lib/sourceMalwareScanner";

const router: IRouter = Router();
router.use(carePlanPreviews);
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_CARE_PLAN_BYTES, files: 1, fields: 1 } });
const scanAvailable = planScanAvailable;
const idOf = (value: string | string[] | undefined) => {
  const s = Array.isArray(value) ? "" : value;
  return s && /^[1-9]\d*$/.test(s) && Number.isSafeInteger(Number(s)) ? Number(s) : null;
};
function validPlanDate(value: unknown) {
  if (value === undefined || value === "") return true;
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}
const detailKeys = ["reference", "name", "careNeeds", "preferences", "communicationConsent", "mobility",
  "personalCare", "nutrition", "medicationSupport", "risksInstructions", "reviewDate"] as const;
// A content revision avoids losing sub-millisecond timestamp precision in JSON.
// Approval and conditional manual saves lock the same care-client row.
const detailsRevision = (c: typeof clientsTable.$inferSelect) => createHash("sha256")
  .update(JSON.stringify(detailKeys.map((key) => c[key]))).digest("hex");
const serialize = (c: typeof clientsTable.$inferSelect) => ({
  ...c,
  detailsRevision: detailsRevision(c),
  archivedAt: c.archivedAt ? c.archivedAt.toISOString() : null,
  archivedBy: c.archivedBy ?? null,
  archivedReason: c.archivedReason ?? null,
  createdAt: c.createdAt.toISOString(),
  updatedAt: c.updatedAt.toISOString(),
});
const archiveCareClientBody = z.strictObject({
  reason: z.string().trim().max(500).nullish(),
});
const safePlan = (p: typeof clientPlansTable.$inferSelect, latestId: number | undefined) => {
  const hasExtractedText = Boolean(p.extractedText.trim());
  return {
    id: p.id, fileName: p.fileName, fileSize: p.fileSize, contentType: p.contentType,
    planDate: p.planDate, uploadedAt: p.uploadedAt.toISOString(), latest: p.id === latestId,
    malwareStatus: p.malwareStatus,
    malwareMessage: p.malwareStatus === "pending"
      ? p.malwareScanStartedAt && scanAvailable(p)
        ? "The previous malware check was interrupted. A manager can retry it."
        : p.malwareScanStartedAt
          ? "Malware check in progress. The plan remains quarantined until it passes."
          : "This plan has not passed a malware scan. A manager can start the check."
      : p.malwareStatus === "clean" && !hasExtractedText
        ? "Malware check passed, but no text could be extracted (scanned/image-only PDF?). AI drafting and cross-reference cannot use it; the original can be downloaded."
        : malwareMessage(p.malwareStatus),
    malwareScannedAt: p.malwareScannedAt?.toISOString() ?? null,
    scanRetryAvailable: scanAvailable(p),
    hasExtractedText,
  };
};

function malwareMessage(status: typeof clientPlansTable.$inferSelect["malwareStatus"]) {
  switch (status) {
    case "clean": return "Malware scan passed.";
    case "rejected": return "Malware detected. This plan is quarantined and cannot be opened.";
    case "error": return "Malware scan failed or was unavailable. This plan is quarantined; ask a manager to retry.";
    case "pending": return "This plan has not passed a malware scan. Ask a manager to scan it.";
    case "unscanned": return "No virus scanner was available. A manager can still open this file.";
  }
}
async function access(req: Request, res: Response, id: number) {
  if (!req.isAuthenticated()) { res.status(401).json({ error: "Sign in required." }); return null; }
  const [user] = await db.select({ role: usersTable.role }).from(usersTable).where(eq(usersTable.id, req.user.id));
  if (!user) { res.status(403).json({ error: "Account unavailable." }); return null; }
  const [client] = await db.select().from(clientsTable).where(eq(clientsTable.id, id));
  if (!client) { res.status(404).json({ error: "Client not found." }); return null; }
  if (user.role !== "admin") {
    if (client.archivedAt) { res.status(404).json({ error: "Client not found." }); return null; }
    const [assignment] = await db.select({ staffId: clientAssignmentsTable.staffId })
      .from(clientAssignmentsTable).where(and(eq(clientAssignmentsTable.clientId, id), eq(clientAssignmentsTable.staffId, req.user.id)));
    if (!assignment) { res.status(404).json({ error: "Client not found." }); return null; }
  }
  return client;
}

router.get("/clients", async (req, res) => {
  if (!req.isAuthenticated()) { res.status(401).json({ error: "Sign in required." }); return; }
  const [user] = await db.select({ role: usersTable.role }).from(usersTable).where(eq(usersTable.id, req.user.id));
  if (!user) { res.status(403).json({ error: "Account unavailable." }); return; }
  const includeArchived = user.role === "admin" && req.query.includeArchived === "true";
  const rows = user.role === "admin"
    ? includeArchived
      ? await db.select().from(clientsTable).orderBy(clientsTable.name)
      : await db.select().from(clientsTable).where(isNull(clientsTable.archivedAt)).orderBy(clientsTable.name)
    : await db.select().from(clientsTable).innerJoin(clientAssignmentsTable, eq(clientsTable.id, clientAssignmentsTable.clientId))
      .where(and(eq(clientAssignmentsTable.staffId, req.user.id), isNull(clientsTable.archivedAt))).orderBy(clientsTable.name);
  res.json(rows.map((r) => serialize("care_clients" in r ? r.care_clients : r as typeof clientsTable.$inferSelect)));
});

router.post("/clients", managerOnly, async (req, res) => {
  const parsed = CreateCareClientBody.safeParse(req.body);
  if (!parsed.success || !parsed.data.reference.trim() || !parsed.data.name.trim()) {
    res.status(400).json({ error: "Valid reference and name required." }); return;
  }
  const [created] = await db.insert(clientsTable).values({ ...parsed.data, reference: parsed.data.reference.trim(), name: parsed.data.name.trim() }).returning();
  res.status(201).json(serialize(created));
});

router.post("/clients/plans/scan-stuck", managerOnly, async (_req, res) => {
  const { queuedPlans, queuedSourceDocuments } = await queueStuckScans({ awaitCompletion: false });
  const total = queuedPlans.length + queuedSourceDocuments.length;
  res.json({
    queuedPlans,
    queuedSourceDocuments,
    message: total === 0
      ? "No stuck care plan or source document checks need retrying right now."
      : `Queued ${queuedPlans.length} care plan check(s)${queuedSourceDocuments.length ? ` and ${queuedSourceDocuments.length} source document check(s)` : ""} to run sequentially in the background.`,
  });
});

router.get("/clients/:id", async (req, res) => {
  const id = idOf(req.params.id);
  if (!id) { res.status(400).json({ error: "Invalid client ID." }); return; }
  const client = await access(req, res, id);
  if (!client) return;
  const [plans, assignments] = await Promise.all([
    db.select().from(clientPlansTable).where(eq(clientPlansTable.clientId, id)).orderBy(desc(clientPlansTable.uploadedAt), desc(clientPlansTable.id)),
    db.select({ staffId: clientAssignmentsTable.staffId }).from(clientAssignmentsTable).where(eq(clientAssignmentsTable.clientId, id)),
  ]);
  res.json({ ...serialize(client), plans: plans.map((p) => safePlan(p, plans[0]?.id)), staffIds: assignments.map((a) => a.staffId) });
});

// Source PDFs belong to manager-only profiles, not to care-plan versions.
// Expose metadata to managers of a linked record for deliberate care-plan import.
router.get("/clients/:id/linked-profile", managerOnly, async (req, res) => {
  const id = idOf(req.params.id);
  if (!id) { res.status(400).json({ error: "Invalid client ID." }); return; }
  const [client] = await db.select({ id: clientsTable.id }).from(clientsTable).where(eq(clientsTable.id, id));
  if (!client) { res.status(404).json({ error: "Client not found." }); return; }
  // Unlike the staff-facing reviewed-profile endpoint, managers must be able
  // to review proposals before the profile has been approved for sharing.
  const [profile] = await db.select({
    id: clientProfilesTable.id, version: clientProfilesTable.version,
    name: clientProfilesTable.name, status: clientProfilesTable.status,
  }).from(clientProfileSharesTable)
    .innerJoin(clientProfilesTable, eq(clientProfileSharesTable.profileId, clientProfilesTable.id))
    .where(eq(clientProfileSharesTable.careClientId, id));
  res.setHeader("Cache-Control", "private, no-store");
  res.json(GetCareClientLinkedProfileResponse.parse({ profile: profile ?? null }));
});

router.get("/clients/:id/linked-source-documents", managerOnly, async (req, res) => {
  const id = idOf(req.params.id);
  if (!id) { res.status(400).json({ error: "Invalid client ID." }); return; }
  const [client] = await db.select({ id: clientsTable.id }).from(clientsTable).where(eq(clientsTable.id, id));
  if (!client) { res.status(404).json({ error: "Client not found." }); return; }
  const docs = await db.select({
    id: clientSourceDocumentsTable.id, profileId: clientProfilesTable.id,
    fileName: clientSourceDocumentsTable.fileName, scanStatus: clientSourceDocumentsTable.scanStatus,
    extractionError: clientSourceDocumentsTable.extractionError,
  }).from(clientProfileSharesTable)
    .innerJoin(clientProfilesTable, eq(clientProfileSharesTable.profileId, clientProfilesTable.id))
    .innerJoin(clientSourceDocumentsTable, eq(clientSourceDocumentsTable.clientId, clientProfilesTable.id))
    .where(eq(clientProfileSharesTable.careClientId, id))
    .orderBy(desc(clientSourceDocumentsTable.uploadedAt));
  res.setHeader("Cache-Control", "private, no-store");
  res.json({ documents: docs });
});

const copySourceBody = z.strictObject({ confirmedCarePlan: z.literal(true) });
router.post("/clients/:id/linked-source-documents/:documentId/copy-to-plan", managerOnly, async (req, res) => {
  const id = idOf(req.params.id);
  const documentId = req.params.documentId;
  if (!id || typeof documentId !== "string" || !z.uuid().safeParse(documentId).success ||
      !copySourceBody.safeParse(req.body).success) {
    res.status(400).json({ error: "Choose a linked source PDF and confirm that it is this client's intended care plan, not a log." }); return;
  }
  const key = newPlanKey();
  let stored = false;
  try {
    // Serialize against source deletion, rescans and profile re-linking. Never
    // infer ownership from the filename or accept raw extracted text as a plan.
    const result = await managerTransaction(req, res, async (tx) => {
      const [sourceRef] = await tx.select({ profileId: clientSourceDocumentsTable.clientId })
        .from(clientSourceDocumentsTable).where(eq(clientSourceDocumentsTable.id, documentId));
      if (!sourceRef) return { status: 404 as const };
      const [profile] = await tx.select({ id: clientProfilesTable.id }).from(clientProfilesTable)
        .where(eq(clientProfilesTable.id, sourceRef.profileId)).for("update");
      if (!profile) return { status: 404 as const };
      const [client] = await tx.select({ id: clientsTable.id }).from(clientsTable)
        .where(eq(clientsTable.id, id)).for("update");
      if (!client) return { status: 404 as const };
      const [share] = await tx.select({ careClientId: clientProfileSharesTable.careClientId })
        .from(clientProfileSharesTable).where(and(
          eq(clientProfileSharesTable.profileId, profile.id), eq(clientProfileSharesTable.careClientId, id),
        )).for("update");
      const [source] = await tx.select().from(clientSourceDocumentsTable)
        .where(and(eq(clientSourceDocumentsTable.id, documentId), eq(clientSourceDocumentsTable.clientId, profile.id))).for("update");
      if (!share || !source) return { status: 404 as const };
      if (source.scanStatus !== "clean") return { status: 423 as const };
      const bytes = await readBoundedBytes(sourceFile(source.objectKey).createReadStream(), source.fileSize);
      checkCarePlanFile(source.fileName, source.contentType, bytes);
      // Insert only a new, quarantined plan. The source scan is NOT transferable.
      await savePlan(key, bytes, source.contentType);
      stored = true;
      const [plan] = await tx.insert(clientPlansTable).values({
        clientId: id, objectKey: key, fileName: source.fileName,
        fileSize: bytes.length, contentType: source.contentType, extractedText: "",
      }).returning();
      return { status: 201 as const, plan };
    });
    if (!result) return;
    if (result.value.status !== 201) {
      res.status(result.value.status).json({ error: result.value.status === 423
        ? "This source PDF is quarantined. Wait for a clean scan before copying."
        : "The original is no longer linked to this care client." }); return;
    }
    const plan = result.value.plan;
    // The background care-plan scanner owns parsing, clean transition, and reconciliation.
    const started = await startPlanScan(plan.id);
    res.status(201).json(safePlan(started ?? plan, plan.id));
  } catch (error) {
    if (stored) {
      const [linked] = await db.select({ id: clientPlansTable.id }).from(clientPlansTable)
        .where(eq(clientPlansTable.objectKey, key));
      if (!linked) {
        try { await removePlan(key); }
        catch (cleanupError) { req.log.error({ err: cleanupError }, "Orphaned copied care plan cleanup failed"); }
      }
    }
    if (error instanceof CarePlanFileError) { res.status(400).json({ error: error.message }); return; }
    req.log.error({ err: error }, "Could not copy linked original to a care-plan version");
    res.status(502).json({ error: "Original could not be copied. Nothing was approved; check the plan list before retrying." });
  }
});

router.patch("/clients/:id", managerOnly, async (req, res) => {
  const id = idOf(req.params.id);
  const parsed = UpdateCareClientBody.safeParse(req.body);
  if (!id || !parsed.success || !parsed.data.name.trim() || !parsed.data.reference.trim()) {
    res.status(400).json({ error: "Valid client reference and name required." }); return;
  }
  const expected = req.header("If-Match");
  if (expected !== undefined && !/^"[a-f0-9]{64}"$/.test(expected)) {
    res.status(400).json({ error: "Invalid client details revision." }); return;
  }
  const result = await managerTransaction(req, res, async (tx) => {
    const [current] = await tx.select().from(clientsTable).where(eq(clientsTable.id, id)).for("update");
    if (!current) return { status: 404 as const };
    if (expected !== undefined && expected !== `"${detailsRevision(current)}"`) return { status: 409 as const };
    const [updated] = await tx.update(clientsTable).set({
      ...parsed.data, name: parsed.data.name.trim(), reference: parsed.data.reference.trim(),
    }).where(eq(clientsTable.id, id)).returning();
    return { status: 200 as const, updated: updated! };
  });
  if (!result) return;
  if (result.value.status !== 200) {
    res.status(result.value.status).json({ error: result.value.status === 409
      ? "Client details changed. Your edits were not saved. Reload the latest details and review your changes."
      : "Client not found." }); return;
  }
  // The content revision is durable. Consented review GETs recheck care-detail
  // fingerprints; a committed manual save must never wait for an AI provider.
  res.json(serialize(result.value.updated));
});

router.put("/clients/:id/assignments", managerOnly, async (req, res) => {
  const id = idOf(req.params.id);
  const parsed = AssignClientStaffBody.safeParse(req.body);
  if (!id || !parsed.success || new Set(parsed.data.staffIds).size !== parsed.data.staffIds.length) {
    res.status(400).json({ error: "Invalid staff selection." }); return;
  }
  const result = await db.transaction(async (tx) => {
    const [client] = await tx.select({ id: clientsTable.id }).from(clientsTable).where(eq(clientsTable.id, id)).for("update");
    if (!client) return "missing";
    const staff = parsed.data.staffIds.length ? await tx.select({ id: usersTable.id }).from(usersTable)
      .where(and(inArray(usersTable.id, parsed.data.staffIds), isNull(usersTable.archivedAt), inArray(usersTable.role, ["staff", "admin"]))) : [];
    if (staff.length !== parsed.data.staffIds.length) return "invalid";
    await tx.delete(clientAssignmentsTable).where(eq(clientAssignmentsTable.clientId, id));
    if (staff.length) await tx.insert(clientAssignmentsTable).values(staff.map((s) => ({ clientId: id, staffId: s.id })));
    return "ok";
  });
  if (result !== "ok") { res.status(result === "missing" ? 404 : 400).json({ error: result === "missing" ? "Client not found." : "Only existing staff or managers can be assigned." }); return; }
  res.json({ staffIds: parsed.data.staffIds });
});

router.post("/clients/:id/plans", managerOnly, (req: Request, res: Response, next: NextFunction) => {
  upload.single("file")(req, res, (err) => {
    if (err) { res.status(400).json({ error: err instanceof multer.MulterError ? "File too large or invalid upload (maximum 10 MB)." : "Invalid upload." }); return; }
    next();
  });
}, async (req, res) => {
  const id = idOf(req.params.id);
  if (!id || !req.file || !validPlanDate(req.body.planDate)) {
    res.status(400).json({ error: "Provide a file and a valid optional plan date." }); return;
  }
  const [client] = await db.select({ id: clientsTable.id }).from(clientsTable).where(eq(clientsTable.id, id));
  if (!client) { res.status(404).json({ error: "Client not found." }); return; }
  try { checkCarePlanFile(req.file.originalname, req.file.mimetype, req.file.buffer); }
  catch (error) {
    if (error instanceof CarePlanFileError) { res.status(400).json({ error: error.message }); return; }
    throw error;
  }
  const key = newPlanKey();
  await savePlan(key, req.file.buffer, req.file.mimetype);
  try {
    const [plan] = await db.insert(clientPlansTable).values({
      clientId: id, objectKey: key, fileName: req.file.originalname.slice(0, 255),
      fileSize: req.file.size, contentType: req.file.mimetype, extractedText: "",
      planDate: req.body.planDate || null,
    }).returning();
    // No parser, AI, or download sees bytes until the persisted original is scanned.
    const started = await startPlanScan(plan.id);
    res.status(201).json(safePlan(started ?? plan, plan.id));
  } catch (error) {
    // Keep linked plans quarantined for manager retry when scanning fails.
    const [linked] = await db.select({ id: clientPlansTable.id }).from(clientPlansTable).where(eq(clientPlansTable.objectKey, key));
    if (!linked) {
      try { await removePlan(key); } catch (cleanupError) { req.log.error({ err: cleanupError }, "Orphaned plan upload cleanup failed"); }
    }
    throw error;
  }
});

router.post("/clients/:id/plans/:planId/scan", managerOnly, async (req, res) => {
  const id = idOf(req.params.id), planId = idOf(req.params.planId);
  if (!id || !planId) { res.status(400).json({ error: "Invalid ID." }); return; }
  const [plan] = await db.select().from(clientPlansTable).where(and(eq(clientPlansTable.id, planId), eq(clientPlansTable.clientId, id)));
  if (!plan) { res.status(404).json({ error: "Plan not found." }); return; }
  if (plan.malwareStatus === "clean" || plan.malwareStatus === "rejected") {
    res.status(409).json({ error: "Only pending, unscanned, or failed scans can be retried." }); return;
  }
  const started = await startPlanScan(plan.id);
  if (!started) { res.status(409).json({ error: "Scan already in progress. Refresh and retry when the check becomes available." }); return; }
  res.json(safePlan(started, started.id));
});

router.get("/clients/:id/plans/:planId/download", async (req, res) => {
  const id = idOf(req.params.id), planId = idOf(req.params.planId);
  if (!id || !planId) { res.status(400).json({ error: "Invalid ID." }); return; }
  if (!await access(req, res, id)) return;
  const [plan] = await db.select().from(clientPlansTable).where(and(eq(clientPlansTable.id, planId), eq(clientPlansTable.clientId, id)));
  if (!plan) { res.status(404).json({ error: "Plan not found." }); return; }
  const manager = req.user?.role === "admin";
  if (plan.malwareStatus !== "clean" && !(manager && plan.malwareStatus === "unscanned")) {
    res.status(423).json({ error: malwareMessage(plan.malwareStatus), malwareStatus: plan.malwareStatus }); return;
  }
  let bytes: Buffer;
  let outcome: "clean" | "rejected" | "error" | "unscanned" = "error";
  try {
    bytes = await readPlanBytes(plan);
    checkCarePlanFile(plan.fileName, plan.contentType, bytes);
    outcome = await sourceMalwareScanner.scanSourceBytes(bytes);
  } catch (error) {
    req.log.warn({ err: error, planId }, "Plan download scan failed");
  }
  if (outcome === "rejected") {
    await db.update(clientPlansTable).set({
      malwareStatus: "rejected", malwareScannedAt: new Date(),
      extractedText: "",
    }).where(and(eq(clientPlansTable.id, planId), eq(clientPlansTable.malwareStatus, "clean")));
    res.status(423).json({ error: malwareMessage("rejected"), malwareStatus: "rejected" }); return;
  }
  if (outcome !== "clean" && !(manager && outcome === "unscanned")) {
    // Scanner unavailability or timeout must not demote a previously verified clean plan.
    // Report the stored status ("clean") so the UI is not misled into showing quarantine.
    res.status(503).json({ error: "Malware scanner is temporarily unavailable. Please try downloading again shortly.", malwareStatus: "clean" }); return;
  }
  // A scan can be slow; respect revocations and a concurrent quarantine before releasing bytes.
  if (!await access(req, res, id)) return;
  const [current] = await db.select({ malwareStatus: clientPlansTable.malwareStatus }).from(clientPlansTable)
    .where(and(eq(clientPlansTable.id, planId), eq(clientPlansTable.clientId, id)));
  if (!current) { res.status(404).json({ error: "Plan not found." }); return; }
  if (current.malwareStatus !== "clean") {
    res.status(423).json({ error: malwareMessage(current.malwareStatus), malwareStatus: current.malwareStatus }); return;
  }
  res.setHeader("Content-Type", plan.contentType);
  res.setHeader("Content-Disposition", `attachment; filename*=UTF-8''${encodeURIComponent(plan.fileName)}`);
  res.setHeader("Cache-Control", "private, no-store");
  res.send(bytes!);
});

router.delete("/clients/:id/plans/:planId", managerOnly, async (req, res) => {
  const id = idOf(req.params.id), planId = idOf(req.params.planId);
  if (!id || !planId) { res.status(400).json({ error: "Invalid ID." }); return; }
  const [plan] = await db.delete(clientPlansTable).where(and(eq(clientPlansTable.id, planId), eq(clientPlansTable.clientId, id))).returning();
  if (!plan) { res.status(404).json({ error: "Plan not found." }); return; }
  await reconcileCareClient(id).catch((err) =>
    req.log.error({ err }, "Care plan deleted; AI review awaits manager request"));
  try { await removePlan(plan.objectKey); }
  catch (error) { req.log.error({ err: error, planId }, "Plan deleted from database; private object cleanup failed"); res.status(500).json({ error: "Plan record deleted, but private file cleanup failed. Contact an administrator." }); return; }
  res.sendStatus(204);
});

router.post("/clients/:id/archive", managerOnly, async (req, res) => {
  const id = idOf(req.params.id);
  const parsed = archiveCareClientBody.safeParse(req.body ?? {});
  if (!id || !parsed.success) {
    res.status(400).json({ error: "Invalid client ID or archive reason (maximum 500 characters)." }); return;
  }
  const reason = parsed.data.reason ? parsed.data.reason.trim() || null : null;
  const result = await managerTransaction(req, res, async (tx) => {
    const [current] = await tx.select().from(clientsTable).where(eq(clientsTable.id, id)).for("update");
    if (!current) return { status: 404 as const };
    if (current.archivedAt) return { status: 200 as const, row: current };
    const [updated] = await tx.update(clientsTable).set({
      archivedAt: new Date(),
      archivedBy: req.user!.id,
      archivedReason: reason,
      updatedAt: new Date(),
    }).where(eq(clientsTable.id, id)).returning();
    return { status: 200 as const, row: updated! };
  });
  if (!result) return;
  if (result.value.status !== 200) {
    res.status(404).json({ error: "Client not found." }); return;
  }
  res.json(serialize(result.value.row));
});

router.post("/clients/:id/restore", managerOnly, async (req, res) => {
  const id = idOf(req.params.id);
  if (!id) { res.status(400).json({ error: "Invalid client ID." }); return; }
  const result = await managerTransaction(req, res, async (tx) => {
    const [current] = await tx.select().from(clientsTable).where(eq(clientsTable.id, id)).for("update");
    if (!current) return { status: 404 as const };
    if (!current.archivedAt) return { status: 200 as const, row: current };
    const [updated] = await tx.update(clientsTable).set({
      archivedAt: null,
      archivedBy: null,
      archivedReason: null,
      updatedAt: new Date(),
    }).where(eq(clientsTable.id, id)).returning();
    return { status: 200 as const, row: updated! };
  });
  if (!result) return;
  if (result.value.status !== 200) {
    res.status(404).json({ error: "Client not found." }); return;
  }
  res.json(serialize(result.value.row));
});

router.delete("/clients/:id", managerOnly, async (req, res) => {
  const id = idOf(req.params.id);
  if (!id) { res.status(400).json({ error: "Invalid ID." }); return; }
  const linkedProfiles = await db.select({ profileId: clientProfileSharesTable.profileId })
    .from(clientProfileSharesTable).where(eq(clientProfileSharesTable.careClientId, id));
  const keys = await db.transaction(async (tx) => {
    const plans = await tx.select({ objectKey: clientPlansTable.objectKey }).from(clientPlansTable).where(eq(clientPlansTable.clientId, id));
    const [deleted] = await tx.delete(clientsTable).where(eq(clientsTable.id, id)).returning({ id: clientsTable.id });
    return deleted ? plans.map((p) => p.objectKey) : null;
  });
  if (!keys) { res.status(404).json({ error: "Client not found." }); return; }
  for (const { profileId } of linkedProfiles) await reconcileProfile(profileId).catch((err) =>
    req.log.error({ err }, "Care client deleted; AI review awaits manager request"));
  const failed = await Promise.all(keys.map(async (key) => {
    try { await removePlan(key); return false; }
    catch (error) { req.log.error({ err: error }, "Deleted client private file cleanup failed"); return true; }
  }));
  if (failed.some(Boolean)) { res.status(500).json({ error: "Client record deleted, but some private files could not be removed. Contact an administrator." }); return; }
  res.sendStatus(204);
});

export default router;

