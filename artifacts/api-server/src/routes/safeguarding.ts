import { randomUUID } from "node:crypto";
import { Router, type Request } from "express";
import { desc, eq, inArray } from "drizzle-orm";
import { db, safeguardingIncidentsTable as incidents, safeguardingDocumentsTable as documents, usersTable,
  type SafeguardingHistory } from "@workspace/db";
import { GetSafeguardingResponse, ReportSafeguardingConcernBody, RequestSafeguardingUploadBody,
  UpdateSafeguardingIncidentResponse, ScanSafeguardingDocumentResponse, RemoveSafeguardingDocumentResponse,
  UpdateSafeguardingIncidentBody } from "@workspace/api-zod";
import { portalActor, portalHandler, portalId, PortalError, requireValue, type PortalTx } from "../lib/portalAccess";
import { safeguardingFileStore, personnelScanner, validatePersonnelBytes } from "../lib/personnelFiles";

// Safeguarding is confidential: any active staff member may raise a concern,
// but only managers can read incidents or download their documents. Reporters
// may attach files to their own concern until a manager starts reviewing it.
const router = Router();
type Actor = Awaited<ReturnType<typeof portalActor>>;
type Incident = typeof incidents.$inferSelect;
type Doc = typeof documents.$inferSelect;

const nameOf = (a: { firstName: string | null; lastName: string | null; staffCode?: string | null }) =>
  [a.firstName, a.lastName].filter(Boolean).join(" ") || a.staffCode || "Staff member";
const reference = (id: number) => `SG-${String(id).padStart(5, "0")}`;
const entry = (actor: Actor, action: string, notes = ""): SafeguardingHistory =>
  ({ at: new Date().toISOString(), action, actor: nameOf(actor), notes });
const isManager = (a: Actor) => a.role === "admin";
const today = () => new Date().toISOString().slice(0, 10);

function tx<T>(req: Request, work: (t: PortalTx, actor: Actor) => Promise<T>) {
  return db.transaction(async t => work(t, await portalActor(t, req)));
}
async function lockIncident(t: PortalTx, id: number) {
  const [row] = await t.select().from(incidents).where(eq(incidents.id, id)).for("update");
  if (!row) throw new PortalError(404, "Safeguarding record not found.");
  return row;
}
function canAttach(actor: Actor, incident: Incident) {
  if (isManager(actor)) return incident.status !== "closed";
  return incident.reportedBy === actor.id && incident.status === "reported";
}
async function docFor(t: PortalTx, id: string) {
  requireValue(/^[0-9a-f-]{36}$/.test(id), "Invalid document ID.");
  const [doc] = await t.select().from(documents).where(eq(documents.id, id)).for("update");
  if (!doc) throw new PortalError(404, "Document not found.");
  return doc;
}
async function names(t: PortalTx, ids: (string | null)[]) {
  const list = [...new Set(ids.filter((v): v is string => !!v))];
  const rows = list.length ? await t.select({ id: usersTable.id, firstName: usersTable.firstName, lastName: usersTable.lastName,
    staffCode: usersTable.staffCode }).from(usersTable).where(inArray(usersTable.id, list)) : [];
  return new Map(rows.map(r => [r.id, nameOf(r)]));
}
const docShape = (d: Doc, who: Map<string, string>) => ({ id: d.id, incidentId: d.incidentId, fileName: d.fileName,
  contentType: d.contentType, size: d.size, status: d.status, uploadedByName: (d.uploadedBy && who.get(d.uploadedBy)) || "Unknown",
  createdAt: d.createdAt.toISOString() });
function incidentShape(i: Incident, docs: Doc[], who: Map<string, string>) {
  return { ...i, reference: reference(i.id), createdAt: i.createdAt.toISOString(), updatedAt: i.updatedAt.toISOString(),
    documents: docs.filter(d => d.incidentId === i.id && d.status !== "removed").map(d => docShape(d, who)) };
}

router.get("/safeguarding", portalHandler(async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.json(GetSafeguardingResponse.parse(await tx(req, async (t, actor) => {
    const own = await t.select().from(incidents).where(eq(incidents.reportedBy, actor.id)).orderBy(desc(incidents.createdAt));
    const ownDocs = own.length ? await t.select().from(documents).where(inArray(documents.incidentId, own.map(i => i.id))) : [];
    const ownReports = own.map(i => ({ id: i.id, reference: reference(i.id), createdAt: i.createdAt.toISOString(), canAttach: canAttach(actor, i),
      documentCount: ownDocs.filter(d => d.incidentId === i.id && d.uploadedBy === actor.id && d.status !== "removed").length }));
    if (!isManager(actor)) return { canManage: false, incidents: [], ownReports };
    const all = await t.select().from(incidents).orderBy(desc(incidents.occurredOn), desc(incidents.id));
    const docs = all.length ? await t.select().from(documents).where(inArray(documents.incidentId, all.map(i => i.id))) : [];
    const who = await names(t, docs.map(d => d.uploadedBy));
    return { canManage: true, incidents: all.map(i => incidentShape(i, docs, who)), ownReports };
  })));
}));

router.post("/safeguarding", portalHandler(async (req, res) => {
  const parsed = ReportSafeguardingConcernBody.strict().safeParse(req.body);
  if (!parsed.success) throw new PortalError(400, "Complete the date, people involved, type of concern and what happened.");
  const data = parsed.data;
  const occurredOn = data.occurredOn;
  requireValue(occurredOn <= today(), "The date of the concern cannot be in the future.");
  requireValue(data.peopleInvolved.trim() && data.description.trim(), "Describe who was involved and what happened.");
  const result = await tx(req, async (t, actor) => {
    const [created] = await t.insert(incidents).values({ requestId: data.requestId, reportedBy: actor.id, reporterName: nameOf(actor),
      occurredOn, location: data.location.trim(), peopleInvolved: data.peopleInvolved.trim(), concernType: data.concernType,
      description: data.description.trim(), immediateAction: data.immediateAction.trim(),
      history: [entry(actor, "reported", "Concern raised.")] }).onConflictDoNothing({ target: incidents.requestId }).returning();
    const row = created ?? (await t.select().from(incidents).where(eq(incidents.requestId, data.requestId)))[0];
    if (!row || row.reportedBy !== actor.id) throw new PortalError(409, "This report could not be recorded. Reload and try again.");
    return { id: row.id, reference: reference(row.id) };
  });
  req.log?.info({ incidentId: result.id }, "Safeguarding concern recorded");
  res.json(result);
}));

router.patch("/safeguarding/:id", portalHandler(async (req, res) => {
  const id = portalId(req.params.id);
  const parsed = UpdateSafeguardingIncidentBody.strict().safeParse(req.body);
  if (!parsed.success) throw new PortalError(400, "Check the safeguarding record fields and try again.");
  const data = parsed.data;
  res.json(UpdateSafeguardingIncidentResponse.parse(await tx(req, async (t, actor) => {
    if (!isManager(actor)) throw new PortalError(403, "Manager access required.");
    const current = await lockIncident(t, id);
    if (current.revision !== data.revision) throw new PortalError(409, "Someone else updated this record. Reload to see the latest version before saving.");
    requireValue(data.peopleInvolved.trim() && data.description.trim(), "People involved and what happened cannot be blank.");
    if (data.status === "closed") requireValue(data.outcome.trim(), "Record the outcome before closing the safeguarding record.");
    const fields = ["status", "riskLevel", "concernType", "location", "peopleInvolved", "description", "immediateAction",
      "localAuthorityReferral", "cqcNotification", "policeNotification", "otherAgencies", "managerNotes", "outcome"] as const;
    const changes = Object.fromEntries(fields.map(f => [f, data[f].trim()])) as Record<(typeof fields)[number], string>;
    const changed = fields.filter(f => changes[f] !== current[f]);
    if (!changed.length && !data.note.trim()) throw new PortalError(400, "There are no changes to save.");
    const action = changes.status !== current.status ? `status_${changes.status}` : "updated";
    const notes = [changed.length ? `Changed: ${changed.join(", ")}` : "", data.note.trim()].filter(Boolean).join(". ");
    const [updated] = await t.update(incidents).set({ ...changes, revision: current.revision + 1, updatedAt: new Date(),
      history: [...current.history, entry(actor, action, notes)] }).where(eq(incidents.id, id)).returning();
    const docs = await t.select().from(documents).where(eq(documents.incidentId, id));
    return incidentShape(updated, docs, await names(t, docs.map(d => d.uploadedBy)));
  })));
}));

router.post("/safeguarding-files/uploads", portalHandler(async (req, res) => {
  const parsed = RequestSafeguardingUploadBody.strict().safeParse(req.body);
  if (!parsed.success) throw new PortalError(400, "Choose a PDF, PNG or JPEG file up to 10 MB.");
  const data = parsed.data;
  requireValue(!/[\/\\\r\n\x00]/.test(data.fileName), "Use a plain filename.");
  const id = randomUUID();
  await tx(req, async (t, actor) => {
    const incident = await lockIncident(t, data.incidentId);
    if (!isManager(actor) && incident.reportedBy !== actor.id) throw new PortalError(404, "Safeguarding record not found.");
    if (!canAttach(actor, incident)) throw new PortalError(409, isManager(actor)
      ? "Reopen this record before adding documents." : "A manager is now reviewing this concern. Give further documents to your manager directly.");
    await t.insert(documents).values({ id, incidentId: incident.id, uploadedBy: actor.id, fileName: data.fileName,
      contentType: data.contentType, size: data.size });
    await t.update(incidents).set({ revision: incident.revision + 1, updatedAt: new Date(),
      history: [...incident.history, entry(actor, "document_added", data.fileName)] }).where(eq(incidents.id, incident.id));
  });
  res.json({ id, uploadUrl: await safeguardingFileStore.uploadUrl(id) });
}));

router.post("/safeguarding-files/:id/scan", portalHandler(async (req, res) => {
  const id = String(req.params.id);
  const scanToken = randomUUID();
  const doc = await tx(req, async (t, actor) => {
    const doc = await docFor(t, id);
    if (!isManager(actor) && doc.uploadedBy !== actor.id) throw new PortalError(404, "Document not found.");
    const interrupted = doc.status === "scanning" && doc.scanStartedAt && doc.scanStartedAt.getTime() < Date.now() - 8 * 60_000;
    if (!["pending", "error"].includes(doc.status) && !interrupted) throw new PortalError(409, "The document is already scanned, being scanned or unavailable. Interrupted scans can be retried after eight minutes.");
    await t.update(documents).set({ status: "scanning", scanToken, scanStartedAt: new Date() }).where(eq(documents.id, id));
    return doc;
  });
  let status = "error", generation: string | null = null;
  try {
    const read = await safeguardingFileStore.read(id, doc.size);
    generation = read.generation;
    status = validatePersonnelBytes(read.bytes, doc.contentType) ? await personnelScanner.scan(read.bytes) : "rejected";
    if (!await safeguardingFileStore.unchanged(id, generation)) status = "error";
  } catch { status = "error"; }
  res.json(ScanSafeguardingDocumentResponse.parse(await tx(req, async t => {
    const current = await docFor(t, id);
    if (current.status !== "scanning" || current.scanToken !== scanToken) throw new PortalError(409, "Document state changed during scanning.");
    const [updated] = await t.update(documents).set({ status, generation, scanToken: null }).where(eq(documents.id, id)).returning();
    return docShape(updated, await names(t, [updated.uploadedBy]));
  })));
}));

router.get("/safeguarding-files/:id/download", portalHandler(async (req, res) => {
  const id = String(req.params.id);
  const check = (t: PortalTx, actor: Actor) => {
    if (!isManager(actor)) throw new PortalError(403, "Only managers can open safeguarding documents.");
    return docFor(t, id);
  };
  const doc = await tx(req, check);
  if ((doc.status !== "clean" && doc.status !== "unscanned") || !doc.generation) throw new PortalError(423, "This document has not passed its malware scan.");
  const read = await safeguardingFileStore.read(id, doc.size, doc.generation);
  // Recheck access and scan state after I/O, before sending confidential bytes.
  const current = await tx(req, check);
  if ((current.status !== "clean" && current.status !== "unscanned") || current.generation !== read.generation) throw new PortalError(423, "This document is no longer available.");
  res.setHeader("Content-Type", doc.contentType);
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Content-Disposition", `attachment; filename*=UTF-8''${encodeURIComponent(doc.fileName)}`);
  res.send(read.bytes);
}));

router.delete("/safeguarding-files/:id", portalHandler(async (req, res) => {
  const id = String(req.params.id);
  const doc = await tx(req, async (t, actor) => {
    if (!isManager(actor)) throw new PortalError(403, "Manager access required.");
    const doc = await docFor(t, id);
    if (doc.status === "removed") throw new PortalError(409, "This document has already been removed.");
    await t.update(documents).set({ status: "removal_pending" }).where(eq(documents.id, id));
    return doc;
  });
  await safeguardingFileStore.remove(id);
  res.json(RemoveSafeguardingDocumentResponse.parse(await tx(req, async (t, actor) => {
    const [updated] = await t.update(documents).set({ status: "removed", generation: null }).where(eq(documents.id, id)).returning();
    const incident = await lockIncident(t, doc.incidentId);
    await t.update(incidents).set({ revision: incident.revision + 1, updatedAt: new Date(),
      history: [...incident.history, entry(actor, "document_removed", doc.fileName)] }).where(eq(incidents.id, incident.id));
    return docShape(updated, await names(t, [updated.uploadedBy]));
  })));
}));

export default router;
