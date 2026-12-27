import { randomUUID } from "node:crypto";
import { and, eq, or, sql } from "drizzle-orm";
import { clientSourceDocumentsTable, db } from "@workspace/db";
import { MAX_SOURCE_BYTES, sourceFile, validateSourcePdf } from "./clientSourceDocuments";
import { scanSourceBytes } from "./sourceMalwareScanner";
import { logger } from "./logger";
import { parseCarePlan } from "./carePlanFiles";
import { reconcileProfile } from "./clientCrossCheck";
import { reconcileDocumentDraft } from "./clientDocumentDraft";

// 30s object read + 130s signature refresh + 240s scanner + extraction/DB overhead.
// Allow ten minutes before treating an interrupted worker as abandoned.
export const SOURCE_SCAN_LEASE_MINUTES = 10;

export function sourceScanState(row: {
  scanStatus: string; scanStartedAt: Date | null; extractionError: string | null;
}, now = Date.now()) {
  const activeLease = !!row.scanStartedAt &&
    row.scanStartedAt.getTime() >= now - SOURCE_SCAN_LEASE_MINUTES * 60_000;
  return {
    scanInProgress: row.scanStatus === "pending" && activeLease,
    scanRetryAvailable: !activeLease && (row.scanStatus === "pending" || row.scanStatus === "error" ||
      row.scanStatus === "clean" && !!row.extractionError),
  };
}

// Leases survive restarts and exclude duplicate workers across API instances.
// A token prevents an expired worker from publishing over a later attempt.
export async function startSourceScan(clientId: string, documentId: string) {
  const claim = await claimSourceScan(clientId, documentId);
  if (claim) void finishSourceScan(claim.row, claim.token).catch(() => {
    // Leave pending on database failure: managers may retry after lease expiry.
    logger.error({ documentId }, "Could not persist source scan result; original remains quarantined");
  });
  return claim?.row;
}

export async function runSourceScan(clientId: string, documentId: string) {
  const claim = await claimSourceScan(clientId, documentId);
  if (!claim) return null;
  return finishSourceScan(claim.row, claim.token);
}

async function claimSourceScan(clientId: string, documentId: string) {
  const token = randomUUID();
  const [row] = await db.update(clientSourceDocumentsTable).set({
    scanStatus: "pending", scanStartedAt: new Date(), scanToken: token, scannedAt: null,
  }).where(and(
    eq(clientSourceDocumentsTable.id, documentId),
    eq(clientSourceDocumentsTable.clientId, clientId),
    or(eq(clientSourceDocumentsTable.scanStatus, "pending"), eq(clientSourceDocumentsTable.scanStatus, "error"),
      and(eq(clientSourceDocumentsTable.scanStatus, "clean"), sql`${clientSourceDocumentsTable.extractionError} IS NOT NULL`)),
    sql`(${clientSourceDocumentsTable.scanStartedAt} IS NULL OR ${clientSourceDocumentsTable.scanStartedAt} < now() - interval '10 minutes')`,
  )).returning();
  return row ? { row, token } : null;
}

// Called only from the manager's document listing. A process may die after
// upload/claim, leaving an orphaned pending scan; never retry a failed scan
// automatically or turn an unverified document into a clean one.
export async function reconcileSourceScans(clientId: string) {
  await db.update(clientSourceDocumentsTable).set({
    scanStatus: "error", scanToken: null, scanStartedAt: null,
  }).where(and(
    eq(clientSourceDocumentsTable.clientId, clientId),
    eq(clientSourceDocumentsTable.scanStatus, "pending"),
    sql`${clientSourceDocumentsTable.scanStartedAt} < now() - interval '10 minutes'`,
  ));
  const orphaned = await db.select({ id: clientSourceDocumentsTable.id })
    .from(clientSourceDocumentsTable).where(and(
      eq(clientSourceDocumentsTable.clientId, clientId),
      eq(clientSourceDocumentsTable.scanStatus, "pending"),
      sql`${clientSourceDocumentsTable.scanToken} IS NULL`,
    ));
  for (const doc of orphaned) await startSourceScan(clientId, doc.id);
}

async function readQuarantinedSource(key: string): Promise<Buffer> {
  const stream = sourceFile(key).createReadStream();
  const timeout = setTimeout(() => stream.destroy(new Error("Source read timed out")), 30_000);
  const chunks: Buffer[] = [];
  let size = 0;
  try {
    for await (const chunk of stream) {
      size += chunk.length;
      if (size > MAX_SOURCE_BYTES) throw new Error("Source exceeds scan limit");
      chunks.push(Buffer.from(chunk));
    }
    return Buffer.concat(chunks);
  } finally {
    clearTimeout(timeout);
    stream.destroy();
  }
}

async function finishSourceScan(row: typeof clientSourceDocumentsTable.$inferSelect, token: string) {
  let status: "clean" | "rejected" | "error" | "unscanned" = "error";
  let extractedText: string | null = null;
  let extractionError: string | null = null;
  try {
    const bytes = await readQuarantinedSource(row.objectKey);
    if (bytes.length !== row.fileSize) throw new Error("Source size changed");
    validateSourcePdf(row.fileName, row.contentType, bytes);
    status = await scanSourceBytes(bytes);
    if (status === "error") logger.warn({ documentId: row.id }, "ClamAV source scan returned error; original remains quarantined");
    if (status === "clean") {
      try { extractedText = await parseCarePlan(row.fileName, row.contentType, bytes); }
      catch (error) { extractionError = error instanceof Error ? error.message : "Document text could not be extracted."; }
    }
  } catch {
    logger.warn({ documentId: row.id }, "Source scan unavailable; original remains quarantined");
  }
  const [updated] = await db.update(clientSourceDocumentsTable).set({
    scanStatus: status, scannedAt: status === "error" ? null : new Date(),
    scanToken: null, scanStartedAt: null, extractedText, extractionError,
  }).where(and(eq(clientSourceDocumentsTable.id, row.id), eq(clientSourceDocumentsTable.scanToken, token))).returning({ id: clientSourceDocumentsTable.id });
  if (updated) await reconcileProfile(row.clientId).catch((err) =>
    logger.error({ err, documentId: row.id }, "Document scan completed; AI reconciliation awaits manager request"));
  if (updated && status === "clean") await reconcileDocumentDraft(row.clientId).catch((err) =>
    logger.error({ err, documentId: row.id }, "Document scan completed; draft reconciliation awaits manager request"));
  return { updated: Boolean(updated), status, extractionError };
}