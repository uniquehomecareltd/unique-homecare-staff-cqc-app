import { randomUUID } from "node:crypto";
import { Router } from "express";
import { eq } from "drizzle-orm";
import { personnelDocumentsTable as documents, personnelItemsTable as items } from "@workspace/db";
import { RequestPersonnelUploadBody } from "@workspace/api-zod";
import { portalHandler, PortalError, requireValue } from "../lib/portalAccess";
import { history, itemFor, personnelTransaction } from "../lib/personnelAccess";
import { personnelFileStore, personnelScanner, validatePersonnelBytes } from "../lib/personnelFiles";
const router = Router();
const shape = (doc: typeof documents.$inferSelect) => ({ id: doc.id, itemId: doc.itemId, fileName: doc.fileName,
  contentType: doc.contentType, size: doc.size, status: doc.status, createdAt: doc.createdAt.toISOString() });
router.post("/personnel-files/uploads", portalHandler(async (req, res) => {
  const parsed = RequestPersonnelUploadBody.strict().safeParse(req.body);
  if (!parsed.success) throw new PortalError(400, "Choose a PDF, PNG or JPEG file up to 10 MB.");
  const data = parsed.data;
  requireValue(!/[\/\\\r\n\x00]/.test(data.fileName), "Use a plain filename.");
  const id = randomUUID();
  await personnelTransaction(req, async (tx, p) => {
    const { item } = await itemFor(tx, p, data.itemId, true);
    requireValue(!["verified", "not_applicable"].includes(item.status), "Request a correction before replacing verified paperwork.");
    if (item.category === "dbs") requireValue(item.retentionUntil && item.retentionUntil >= new Date().toISOString().slice(0, 10) &&
      item.retentionReason.trim(), "DBS certificate uploads require a documented retention reason and a current retention date. Prefer verification metadata.");
    await tx.insert(documents).values({ id, itemId: item.id, fileName: data.fileName, contentType: data.contentType, size: data.size });
    await tx.update(items).set({ revision: item.revision + 1, status: "received", verifiedBy: null, verifiedAt: null,
      history: [...item.history, history(p, "upload_requested", "Private original awaits upload and malware scan.")] }).where(eq(items.id, item.id));
  });
  res.json({ id, uploadUrl: await personnelFileStore.uploadUrl(id) });
}));
router.post("/personnel-files/:id/scan", portalHandler(async (req, res) => {
  const id = String(req.params.id);
  const scanToken = randomUUID();
  const doc = await personnelTransaction(req, async (tx, p) => {
    const [doc] = await tx.select().from(documents).where(eq(documents.id, id));
    if (!doc) throw new PortalError(404, "Document not found.");
    await itemFor(tx, p, doc.itemId, true);
    const interrupted = doc.status === "scanning" && doc.scanStartedAt && doc.scanStartedAt.getTime() < Date.now() - 8 * 60_000;
    if (!["pending", "error"].includes(doc.status) && !interrupted) throw new PortalError(409, "The document is already scanned, being scanned or unavailable. Interrupted scans can be retried after eight minutes.");
    await tx.update(documents).set({ status: "scanning", scanToken, scanStartedAt: new Date() }).where(eq(documents.id, id));
    return doc;
  });
  let status = "error", generation: string | null = null;
  try {
    const read = await personnelFileStore.read(id, doc.size);
    generation = read.generation;
    status = validatePersonnelBytes(read.bytes, doc.contentType) ? await personnelScanner.scan(read.bytes) : "rejected";
    if (!await personnelFileStore.unchanged(id, generation)) status = "error";
  } catch { status = "error"; }
  res.json(await personnelTransaction(req, async (tx, p) => {
    await itemFor(tx, p, doc.itemId, true);
    const [current] = await tx.select().from(documents).where(eq(documents.id, id));
    if (current.status !== "scanning" || current.scanToken !== scanToken) throw new PortalError(409, "Document state changed during scanning.");
    const [updated] = await tx.update(documents).set({ status, generation, scanToken: null }).where(eq(documents.id, id)).returning();
    return shape(updated);
  }));
}));
router.get("/personnel-files/:id/download", portalHandler(async (req, res) => {
  const id = String(req.params.id);
  const doc = await personnelTransaction(req, async (tx, p) => {
    const [doc] = await tx.select().from(documents).where(eq(documents.id, id));
    if (!doc) throw new PortalError(404, "Document not found.");
    const { item } = await itemFor(tx, p, doc.itemId);
    if (item.archived && !p.manager) throw new PortalError(404, "Document not found.");
    const managerUnscanned = p.manager && doc.status === "unscanned" && doc.generation;
    if ((doc.status !== "clean" && !managerUnscanned) || !doc.generation) throw new PortalError(423, "This document has not passed its malware scan.");
    return doc;
  });
  const read = await personnelFileStore.read(id, doc.size, doc.generation!);
  // Recheck access and scan state after I/O, before sending confidential bytes.
  await personnelTransaction(req, async (tx, p) => {
    const [current] = await tx.select().from(documents).where(eq(documents.id, id));
    const { item } = await itemFor(tx, p, doc.itemId);
    const managerUnscanned = p.manager && current.status === "unscanned";
    if ((item.archived && !p.manager) || (current.status !== "clean" && !managerUnscanned) || current.generation !== read.generation)
      throw new PortalError(423, "This document is no longer available.");
  });
  res.setHeader("Content-Type", doc.contentType);
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Content-Disposition", `attachment; filename*=UTF-8''${encodeURIComponent(doc.fileName)}`);
  res.send(read.bytes);
}));
export default router;
