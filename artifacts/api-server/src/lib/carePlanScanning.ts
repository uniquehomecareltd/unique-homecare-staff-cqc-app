import { randomUUID } from "node:crypto";
import { and, asc, eq, inArray, ne, or, sql } from "drizzle-orm";
import {
  clientPlansTable,
  clientProfileSharesTable,
  clientSourceDocumentsTable,
  db,
} from "@workspace/db";
import { CarePlanFileError, MAX_CARE_PLAN_BYTES, checkCarePlanFile, parseCarePlan, planFile } from "./carePlanFiles";
import { reconcileCareClient } from "./clientCrossCheck";
import { reconcileDocumentDraft } from "./clientDocumentDraft";
import { runSourceScan, startSourceScan } from "./clientSourceScanning";
import { logger } from "./logger";
import { sourceMalwareScanner, type ScanResult } from "./sourceMalwareScanner";

// Signature refresh (130s), scan (240s), source read (30s), queue (260s), and PDF parsing
// can exceed five minutes on a cold instance. A timed-out worker must lose its token
// before another worker can publish a result.
export const PLAN_SCAN_LEASE_MS = 10 * 60_000;
const STUCK_BATCH_SIZE = 20;

// Hard safety boundary: Jean Bampton (care_clients.id = 9) is excluded from all bulk retries and recovery.
export const EXCLUDED_CARE_CLIENT_ID = 9;
export const JEAN_RAWSTRON_ERRORED_SOURCE_DOC_ID = "8c899265-19e9-4dea-a170-08385d9cb257";

export const planScanAvailable = (p: typeof clientPlansTable.$inferSelect, now = Date.now()) =>
  (p.malwareStatus === "pending" || p.malwareStatus === "error" || p.malwareStatus === "unscanned") &&
  (!p.malwareScanStartedAt || p.malwareScanStartedAt.getTime() < now - PLAN_SCAN_LEASE_MS);

export async function readBoundedBytes(
  stream: ReturnType<ReturnType<typeof planFile>["createReadStream"]>,
  expectedSize: number,
): Promise<Buffer> {
  const timeout = setTimeout(() => stream.destroy(new Error("Plan read timed out")), 30_000);
  const chunks: Buffer[] = [];
  let size = 0;
  try {
    for await (const chunk of stream) {
      size += chunk.length;
      if (size > MAX_CARE_PLAN_BYTES) throw new Error("Plan exceeds scan limit");
      chunks.push(Buffer.from(chunk));
    }
    if (size !== expectedSize) throw new Error("Private original size changed");
    return Buffer.concat(chunks);
  } finally {
    clearTimeout(timeout);
    stream.destroy();
  }
}

export async function readPlanBytes(plan: typeof clientPlansTable.$inferSelect): Promise<Buffer> {
  return readBoundedBytes(planFile(plan.objectKey).createReadStream(), plan.fileSize);
}

export async function reconcileScannedPlan(clientId: number) {
  await reconcileCareClient(clientId).catch((err) =>
    logger.error({ err, clientId }, "Care plan scanned; AI review awaits manager request"));
  const links = await db.select({ profileId: clientProfileSharesTable.profileId })
    .from(clientProfileSharesTable).where(eq(clientProfileSharesTable.careClientId, clientId));
  for (const { profileId } of links) {
    await reconcileDocumentDraft(profileId).catch((err) =>
      logger.error({ err, clientId, profileId }, "Care plan scanned; document draft awaits manager request"));
  }
}

export async function claimPlanScan(planId: number) {
  const token = randomUUID();
  const [claimed] = await db.update(clientPlansTable).set({
    malwareStatus: "pending",
    malwareScanStartedAt: new Date(),
    malwareScanToken: token,
    malwareScannedAt: null,
  }).where(and(
    eq(clientPlansTable.id, planId),
    or(eq(clientPlansTable.malwareStatus, "pending"), eq(clientPlansTable.malwareStatus, "error")),
    sql`(${clientPlansTable.malwareScanStartedAt} IS NULL OR ${clientPlansTable.malwareScanStartedAt} < now() - interval '10 minutes')`,
  )).returning();
  return claimed ? { claimed, token } : null;
}

async function persistPlanScanResult(
  claimed: typeof clientPlansTable.$inferSelect,
  token: string,
  status: ScanResult,
  bytes?: Buffer,
): Promise<{ updated: typeof clientPlansTable.$inferSelect | null; status: ScanResult; extractedLength: number }> {
  let text = "";
  if (status === "error") {
    logger.warn({ planId: claimed.id, clientId: claimed.clientId }, "ClamAV care plan scan returned error; plan remains quarantined");
  }
  if (status === "clean" && bytes) {
    try {
      text = await parseCarePlan(claimed.fileName, claimed.contentType, bytes);
    } catch (extractErr) {
      // ClamAV verified clean; extraction failure (e.g. image-only PDF) keeps the
      // original downloadable while blocking AI drafting via empty extractedText.
      text = "";
      logger.warn({
        planId: claimed.id,
        clientId: claimed.clientId,
        reason: extractErr instanceof CarePlanFileError ? extractErr.message : "Text extraction failed",
      }, "Care plan passed malware scan, but no text could be extracted");
    }
  }

  const [updated] = await db.update(clientPlansTable).set({
    malwareStatus: status,
    malwareScannedAt: status === "error" ? null : new Date(),
    malwareScanStartedAt: null,
    malwareScanToken: null,
    extractedText: status === "clean" ? text : "",
  }).where(and(
    eq(clientPlansTable.id, claimed.id),
    eq(clientPlansTable.malwareScanToken, token),
  )).returning();

  if (updated && status === "clean") {
    await reconcileScannedPlan(claimed.clientId);
  }
  return { updated: updated ?? null, status, extractedLength: status === "clean" ? text.length : 0 };
}

export async function finishPlanScan(
  claimed: typeof clientPlansTable.$inferSelect,
  token: string,
  precomputed?: { status: ScanResult; bytes?: Buffer },
): Promise<{ updated: typeof clientPlansTable.$inferSelect | null; status: ScanResult; extractedLength: number }> {
  if (precomputed) {
    return persistPlanScanResult(claimed, token, precomputed.status, precomputed.bytes);
  }
  let status: ScanResult = "error";
  let bytes: Buffer | undefined;
  try {
    bytes = await readPlanBytes(claimed);
    checkCarePlanFile(claimed.fileName, claimed.contentType, bytes);
    status = await sourceMalwareScanner.scanSourceBytes(bytes);
  } catch (err) {
    // Missing, tampered, invalid, or unscannable originals cannot be marked clean.
    logger.warn({ err, planId: claimed.id, clientId: claimed.clientId }, "Care plan scan unavailable; plan remains quarantined");
    status = "error";
    bytes = undefined;
  }
  return persistPlanScanResult(claimed, token, status, bytes);
}

export async function startPlanScan(planId: number) {
  const claim = await claimPlanScan(planId);
  if (!claim) return null;
  void finishPlanScan(claim.claimed, claim.token).catch((err) => {
    logger.error({ err, planId }, "Could not persist care plan scan result; original remains quarantined");
  });
  return claim.claimed;
}

export async function runPlanScan(planId: number) {
  const claim = await claimPlanScan(planId);
  if (!claim) return null;
  return finishPlanScan(claim.claimed, claim.token);
}

let stuckScanChain: Promise<void> = Promise.resolve();

export interface QueuedStuckPlan {
  id: number;
  clientId: number;
  fileName: string;
  previousStatus: string;
}

export interface QueuedStuckSourceDoc {
  id: string;
  clientId: string;
  fileName: string;
  previousStatus: string;
}

export async function queueStuckScans(options: { awaitCompletion?: boolean } = {}): Promise<{
  queuedPlans: QueuedStuckPlan[];
  queuedSourceDocuments: QueuedStuckSourceDoc[];
}> {
  const stuckPlans = await db.select({
    id: clientPlansTable.id,
    clientId: clientPlansTable.clientId,
    fileName: clientPlansTable.fileName,
    malwareStatus: clientPlansTable.malwareStatus,
  }).from(clientPlansTable).where(and(
    ne(clientPlansTable.clientId, EXCLUDED_CARE_CLIENT_ID),
    inArray(clientPlansTable.malwareStatus, ["pending", "error"]),
    sql`(${clientPlansTable.malwareScanStartedAt} IS NULL OR ${clientPlansTable.malwareScanStartedAt} < now() - interval '10 minutes')`,
  )).orderBy(asc(clientPlansTable.id));

  const stuckSourceDocs = await db.select({
    id: clientSourceDocumentsTable.id,
    clientId: clientSourceDocumentsTable.clientId,
    fileName: clientSourceDocumentsTable.fileName,
    scanStatus: clientSourceDocumentsTable.scanStatus,
  }).from(clientSourceDocumentsTable).where(and(
    eq(clientSourceDocumentsTable.id, JEAN_RAWSTRON_ERRORED_SOURCE_DOC_ID),
    inArray(clientSourceDocumentsTable.scanStatus, ["pending", "error"]),
    sql`(${clientSourceDocumentsTable.scanStartedAt} IS NULL OR ${clientSourceDocumentsTable.scanStartedAt} < now() - interval '10 minutes')`,
  ));

  const queuedPlans: QueuedStuckPlan[] = stuckPlans.map((p) => ({
    id: p.id,
    clientId: p.clientId,
    fileName: p.fileName,
    previousStatus: p.malwareStatus,
  }));
  const queuedSourceDocuments: QueuedStuckSourceDoc[] = stuckSourceDocs.map((d) => ({
    id: d.id,
    clientId: d.clientId,
    fileName: d.fileName,
    previousStatus: d.scanStatus,
  }));

  if (queuedPlans.length === 0 && queuedSourceDocuments.length === 0) {
    return { queuedPlans, queuedSourceDocuments };
  }

  const runBatch = async () => {
    const eligiblePlans = queuedPlans.filter((plan) => plan.clientId !== EXCLUDED_CARE_CLIENT_ID);

    for (let offset = 0; offset < eligiblePlans.length; offset += STUCK_BATCH_SIZE) {
      const chunk = eligiblePlans.slice(offset, offset + STUCK_BATCH_SIZE);
      const ready: {
        claimed: typeof clientPlansTable.$inferSelect;
        token: string;
        key: string;
        bytes: Buffer;
      }[] = [];

      for (const plan of chunk) {
        if (plan.clientId === EXCLUDED_CARE_CLIENT_ID) continue;
        try {
          const claim = await claimPlanScan(plan.id);
          if (!claim) {
            logger.info({ planId: plan.id, clientId: plan.clientId, outcome: "skipped", extractedLength: 0 },
              "Stuck care plan scan finished");
            continue;
          }
          try {
            const bytes = await readPlanBytes(claim.claimed);
            checkCarePlanFile(claim.claimed.fileName, claim.claimed.contentType, bytes);
            ready.push({ claimed: claim.claimed, token: claim.token, key: String(claim.claimed.id), bytes });
          } catch (err) {
            logger.warn({ err, planId: plan.id, clientId: plan.clientId }, "Care plan scan unavailable; plan remains quarantined");
            const result = await finishPlanScan(claim.claimed, claim.token, { status: "error" });
            logger.info({
              planId: plan.id,
              clientId: plan.clientId,
              outcome: result.status,
              extractedLength: result.extractedLength,
            }, "Stuck care plan scan finished");
          }
        } catch (err) {
          logger.error({ err, planId: plan.id, clientId: plan.clientId }, "Stuck care plan scan failed");
        }
      }

      if (ready.length > 0) {
        let verdicts = new Map<string, ScanResult>();
        try {
          verdicts = await sourceMalwareScanner.scanSourceBatch(
            ready.map((item) => ({ key: item.key, bytes: item.bytes })),
          );
        } catch (err) {
          logger.error({ err, count: ready.length }, "Stuck care plan batch scan failed");
        }

        for (const item of ready) {
          try {
            const status = verdicts.get(item.key) ?? "error";
            const result = await finishPlanScan(item.claimed, item.token, { status, bytes: item.bytes });
            logger.info({
              planId: item.claimed.id,
              clientId: item.claimed.clientId,
              outcome: result.status,
              extractedLength: result.extractedLength,
            }, "Stuck care plan scan finished");
          } catch (err) {
            logger.error({ err, planId: item.claimed.id, clientId: item.claimed.clientId }, "Stuck care plan scan failed");
          }
        }
      }
    }

    for (const doc of queuedSourceDocuments) {
      try {
        if (options.awaitCompletion) {
          const result = await runSourceScan(doc.clientId, doc.id);
          logger.info({
            documentId: doc.id,
            profileId: doc.clientId,
            outcome: result ? result.status : "skipped",
            extractionError: result?.extractionError ?? null,
          }, "Stuck source document scan finished");
        } else {
          const started = await startSourceScan(doc.clientId, doc.id);
          logger.info({
            documentId: doc.id,
            profileId: doc.clientId,
            queued: Boolean(started),
          }, "Stuck source document scan queued");
        }
      } catch (err) {
        logger.error({ err, documentId: doc.id }, "Stuck source document scan failed");
      }
    }
  };

  const task = stuckScanChain.then(runBatch, runBatch);
  stuckScanChain = task.catch(() => {});
  if (options.awaitCompletion) {
    await task;
  }
  return { queuedPlans, queuedSourceDocuments };
}
