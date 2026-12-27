import { Router } from "express";
import { and, eq, gt, sql } from "drizzle-orm";
import { db, personnelDocumentsTable as documents, personnelReferencesTable as references, personnelTable as people } from "@workspace/db";
import { PersonnelCommandBody, SubmitRefereeFormBody, GetRefereeFormResponse, ExportPersonnelFormsBody } from "@workspace/api-zod";
import { portalHandler, PortalError, requireValue } from "../lib/portalAccess";
import { hashPortalToken, itemFor, manager, personnelTransaction, personnelWorkspace, submittedFormExport } from "../lib/personnelAccess";
import { executePersonnelCommand } from "../lib/personnelCommands";
import { personnelFileStore } from "../lib/personnelFiles";
const router = Router();
router.get(["/staff-portal/hr", "/recruitment-access/application"], portalHandler(async (req, res) => {
  res.json(await personnelTransaction(req, (tx, p) => personnelWorkspace(tx, p)));
}));
router.post(["/staff-portal/hr", "/recruitment-access/application"], portalHandler(async (req, res) => {
  const parsed = PersonnelCommandBody.strict().safeParse(req.body);
  if (!parsed.success) throw new PortalError(400, "Check the required fields and dates.");
  const c = parsed.data;
  const result = await personnelTransaction(req, async (tx, p) => {
    const result = await executePersonnelCommand(tx, p, c);
    return { ...result, workspace: await personnelWorkspace(tx, p) };
  });
  if (c.action === "remove_document" && c.documentId) {
    // Durable inaccessible tombstone is committed before any remote deletion.
    await personnelTransaction(req, async (tx, p) => {
      manager(p);
      const [doc] = await tx.select().from(documents).where(eq(documents.id, c.documentId!));
      if (!doc || !["removal_pending", "removed"].includes(doc.status)) throw new PortalError(409, "Document removal is not pending.");
      await itemFor(tx, p, doc.itemId);
    });
    try { await personnelFileStore.remove(c.documentId); }
    catch { throw new PortalError(503, "The file is inaccessible but storage deletion has not finished. Retry the same removal to finish safely."); }
    result.workspace = await personnelTransaction(req, async (tx, p) => {
      manager(p);
      await tx.update(documents).set({ status: "removed", generation: null }).where(eq(documents.id, c.documentId!));
      return personnelWorkspace(tx, p);
    });
  }
  res.json(result);
}));
router.post("/staff-portal/hr/form-export", portalHandler(async (req, res) => {
  if (req.get("X-Portal-Token") !== undefined) throw new PortalError(403, "Manager access required.");
  const parsed = ExportPersonnelFormsBody.strict().safeParse(req.body);
  if (!parsed.success) throw new PortalError(400, "Select at least one submitted form to download.");
  res.setHeader("Cache-Control", "no-store");
  res.json(await personnelTransaction(req, (tx, p) => submittedFormExport(tx, p, parsed.data)));
}));
async function referenceTransaction<T>(req: import("express").Request,
  work: (tx: Parameters<Parameters<typeof db.transaction>[0]>[0], ref: typeof references.$inferSelect, person: typeof people.$inferSelect) => Promise<T>) {
  const token = req.get("X-Portal-Token");
  if (!token || !/^[0-9a-f]{64}$/.test(token)) throw new PortalError(401, "This reference invitation is invalid or unavailable.");
  return db.transaction(async tx => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('personnel_workflow'))`);
    const [ref] = await tx.select().from(references).where(and(eq(references.accessHash, hashPortalToken(token)),
      gt(references.expiresAt, sql`clock_timestamp()`)));
    if (!ref || ref.status === "revoked") throw new PortalError(401, "This reference invitation is expired, revoked or unavailable.");
    const [person] = await tx.select().from(people).where(eq(people.id, ref.personId));
    if (!person || ["archived", "withdrawn", "rejected"].includes(person.stage)) throw new PortalError(401, "This reference request is no longer open.");
    return work(tx, ref, person);
  });
}
function refereeView(ref: typeof references.$inferSelect, person: typeof people.$inferSelect) {
  return GetRefereeFormResponse.parse({ applicantName: person.name, roleApplied: person.roleApplied,
    refereeName: ref.name, relationship: ref.relationship, status: ref.status, response: ref.response });
}
router.get("/recruitment-access/reference", portalHandler(async (req, res) => {
  res.json(await referenceTransaction(req, async (_tx, ref, person) => refereeView(ref, person)));
}));
router.post("/recruitment-access/reference", portalHandler(async (req, res) => {
  const parsed = SubmitRefereeFormBody.strict().safeParse(req.body);
  if (!parsed.success) throw new PortalError(400, "Complete every reference section.");
  requireValue(parsed.data.declaration && Object.entries(parsed.data).every(([key, value]) =>
    key === "declaration" || (typeof value === "string" && value.trim())), "Confirm the declaration and complete every section.");
  res.json(await referenceTransaction(req, async (tx, ref, person) => {
    if (ref.response) {
      if (Object.keys(parsed.data).every(key => ref.response![key as keyof typeof parsed.data] === parsed.data[key as keyof typeof parsed.data]))
        return refereeView(ref, person);
      throw new PortalError(409, "This reference has already been submitted. Contact the manager to make a correction.");
    }
    const [saved] = await tx.update(references).set({ response: parsed.data, status: "received" }).where(eq(references.id, ref.id)).returning();
    return refereeView(saved, person);
  }));
}));
export default router;
