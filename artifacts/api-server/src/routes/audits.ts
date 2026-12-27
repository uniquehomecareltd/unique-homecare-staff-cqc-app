import { Router, type IRouter } from "express";
import { and, eq } from "drizzle-orm";
import { db, auditsTable, auditFindingsTable, actionsTable, kloesTable, documentsTable, evidenceTable } from "@workspace/db";
import {
  CreateAuditBody,
  GetAuditParams,
  UpdateAuditParams,
  UpdateAuditBody,
  CreateAuditFindingBody, UpdateAuditFindingBody, AddAuditFollowupBody,
} from "@workspace/api-zod";
import { managerOnly, managerTransaction } from "../middlewares/managerOnly";
import { loadReviewDecisionSets } from "../lib/dataReview";

const router: IRouter = Router();
router.use("/audits", managerOnly);
const idOf = (value: unknown): number | null => {
  const n = Number(value);
  return typeof value === "string" && /^[1-9]\d*$/.test(value) && Number.isSafeInteger(n) ? n : null;
};
const auditView = (a: typeof auditsTable.$inferSelect) => ({
  ...a, createdAt: a.createdAt.toISOString(), updatedAt: a.updatedAt.toISOString(),
});
async function referencesValid(kloeId?: number, documentId?: number | null, evidenceId?: number | null) {
  if (kloeId && !(await db.select({ id: kloesTable.id }).from(kloesTable).where(eq(kloesTable.id, kloeId)))[0]) return false;
  if (documentId && !(await db.select({ id: documentsTable.id }).from(documentsTable).where(eq(documentsTable.id, documentId)))[0]) return false;
  if (evidenceId) {
    const [e] = await db.select().from(evidenceTable).where(eq(evidenceTable.id, evidenceId));
    if (!e || (kloeId && e.kloeId !== kloeId)) return false;
  }
  return true;
}
async function findingView(f: typeof auditFindingsTable.$inferSelect) {
  const [kloe] = await db.select({ code: kloesTable.code }).from(kloesTable).where(eq(kloesTable.id, f.kloeId));
  const actions = await db.select().from(actionsTable).where(eq(actionsTable.auditFindingId, f.id));
  return { ...f, kloeCode: kloe?.code ?? "", createdAt: f.createdAt.toISOString(),
    updatedAt: f.updatedAt.toISOString(), actions: actions.map(a => ({
      ...a, kloeCode: kloe?.code ?? "", createdAt: a.createdAt.toISOString(),
      updatedAt: a.updatedAt.toISOString(), completedAt: a.completedAt?.toISOString() ?? null,
    })) };
}

router.get("/audits", async (req, res): Promise<void> => {
  const includeArchived = req.query.includeArchived === "true";
  const [rows, decisions] = await Promise.all([
    db.select().from(auditsTable).orderBy(auditsTable.auditDate),
    loadReviewDecisionSets(),
  ]);
  const visible = includeArchived
    ? rows
    : rows.filter((a) => !decisions.archived.audit.has(a.id));
  res.json(
    visible.map((a) => ({
      ...auditView(a),
      archived: decisions.archived.audit.has(a.id),
    }))
  );
});

router.post("/audits", async (req, res): Promise<void> => {
  const parsed = CreateAuditBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  if (parsed.data.reportDocumentId && !await referencesValid(undefined, parsed.data.reportDocumentId)) {
    res.status(400).json({ error: "Report document not found." }); return;
  }

  const result = await managerTransaction(req, res, async tx =>
    (await tx.insert(auditsTable).values(parsed.data).returning())[0]);
  if (!result) return;
  const row = result.value;

  res.status(201).json(auditView(row));
});

router.get("/audits/:id", async (req, res): Promise<void> => {
  const raw = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const parsed = GetAuditParams.safeParse({ id: raw });
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }

  const [row] = await db
    .select()
    .from(auditsTable)
    .where(eq(auditsTable.id, parsed.data.id));

  if (!row) {
    res.status(404).json({ error: "Audit not found" });
    return;
  }

  res.json(auditView(row));
});

router.patch("/audits/:id", async (req, res): Promise<void> => {
  const raw = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const params = UpdateAuditParams.safeParse({ id: raw });
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }

  const body = UpdateAuditBody.safeParse(req.body);
  if (!body.success) {
    res.status(400).json({ error: body.error.message });
    return;
  }
  if (body.data.reportDocumentId && !await referencesValid(undefined, body.data.reportDocumentId)) {
    res.status(400).json({ error: "Report document not found." }); return;
  }

  const updateData: Record<string, unknown> = {};
  if (body.data.title !== undefined) updateData.title = body.data.title;
  if (body.data.auditDate !== undefined) updateData.auditDate = body.data.auditDate;
  if (body.data.overallRating !== undefined) updateData.overallRating = body.data.overallRating;
  if (body.data.notes !== undefined) updateData.notes = body.data.notes;
  if (body.data.conductedBy !== undefined) updateData.conductedBy = body.data.conductedBy;
  if (body.data.inspectionType !== undefined) updateData.inspectionType = body.data.inspectionType;
  if (body.data.reportDocumentId !== undefined) updateData.reportDocumentId = body.data.reportDocumentId;

  const result = await managerTransaction(req, res, async tx => {
    const [previous] = await tx.select().from(auditsTable)
      .where(eq(auditsTable.id, params.data.id)).for("update");
    if (!previous || previous.updatedAt.getTime() !== new Date(body.data.updatedAt).getTime()) return null;
    if (previous.recordKind === "ai_evidence_review" &&
      Object.keys(body.data).some(k => !["title", "notes", "updatedAt"].includes(k))) return "ai" as const;
    const [row] = await tx.update(auditsTable).set(updateData)
      .where(eq(auditsTable.id, params.data.id)).returning();
    return row;
  });
  if (!result) return;
  const row = result.value;

  if (row === "ai") {
    res.status(400).json({ error: "AI evidence reviews have no inspection date, conductor, type or rating. Only the title and summary may be edited." }); return;
  }
  if (!row) {
    res.status(409).json({ error: "Audit changed or was removed. Refresh and try again." });
    return;
  }

  res.json(auditView(row));
});

router.get("/audits/:id/findings", async (req, res): Promise<void> => {
  const id = idOf(req.params.id);
  if (!id) { res.status(400).json({ error: "Invalid audit ID." }); return; }
  const [audit] = await db.select({ id: auditsTable.id }).from(auditsTable).where(eq(auditsTable.id, id));
  if (!audit) { res.status(404).json({ error: "Audit not found." }); return; }
  res.json(await Promise.all((await db.select().from(auditFindingsTable)
    .where(eq(auditFindingsTable.auditId, id)).orderBy(auditFindingsTable.id)).map(findingView)));
});
router.post("/audits/:id/findings", async (req, res): Promise<void> => {
  const id = idOf(req.params.id);
  const parsed = CreateAuditFindingBody.safeParse(req.body);
  if (!id || !parsed.success || Object.keys(req.body ?? {}).some(k => !["title", "detail", "findingType", "kloeId", "documentId", "evidenceId"].includes(k))) {
    res.status(400).json({ error: "Invalid finding." }); return;
  }
  if (!await referencesValid(parsed.data.kloeId, parsed.data.documentId, parsed.data.evidenceId)) {
    res.status(400).json({ error: "KLOE or evidence record not found." }); return;
  }
  const result = await managerTransaction(req, res, async tx => {
    const [audit] = await tx.select().from(auditsTable).where(eq(auditsTable.id, id)).for("update");
    if (!audit) return null;
    return (await tx.insert(auditFindingsTable).values({ ...parsed.data, auditId: id,
      ...(audit.recordKind === "ai_evidence_review" ? { aiSuggestion: true, findingType: "observation" } : {}),
      title: parsed.data.title.trim(), detail: parsed.data.detail.trim() }).returning())[0];
  });
  if (!result) return;
  if (!result.value) { res.status(404).json({ error: "Audit not found." }); return; }
  res.status(201).json(await findingView(result.value));
});
router.patch("/audits/:id/findings/:findingId", async (req, res): Promise<void> => {
  const auditId = idOf(req.params.id), findingId = idOf(req.params.findingId);
  const parsed = UpdateAuditFindingBody.safeParse(req.body);
  if (!auditId || !findingId || !parsed.success ||
    Object.keys(req.body ?? {}).some(k => !["updatedAt", "title", "detail", "findingType", "kloeId", "documentId", "evidenceId"].includes(k))) {
    res.status(400).json({ error: "Invalid finding update." }); return;
  }
  const { updatedAt, ...changes } = parsed.data;
  if (!Object.keys(changes).length) { res.status(400).json({ error: "No changes supplied." }); return; }
  if (!await referencesValid(changes.kloeId, changes.documentId, changes.evidenceId)) {
    res.status(400).json({ error: "KLOE or evidence record not found." }); return;
  }
  const result = await managerTransaction(req, res, async tx => {
    const [existing] = await tx.select().from(auditFindingsTable)
      .where(and(eq(auditFindingsTable.id, findingId), eq(auditFindingsTable.auditId, auditId))).for("update");
    if (!existing || existing.updatedAt.getTime() !== new Date(updatedAt).getTime()) return null;
    if (existing.aiSuggestion && ((changes.findingType && changes.findingType !== "observation") ||
      (changes.kloeId && changes.kloeId !== existing.kloeId) ||
      changes.documentId !== undefined || changes.evidenceId !== undefined)) return "invalid" as const;
    const targetKloe = changes.kloeId ?? existing.kloeId;
    const targetEvidence = changes.evidenceId === undefined ? existing.evidenceId : changes.evidenceId;
    if (targetEvidence) {
      const [e] = await tx.select().from(evidenceTable).where(eq(evidenceTable.id, targetEvidence));
      if (!e || e.kloeId !== targetKloe) return "invalid" as const;
    }
    // A KLOE with existing linked actions cannot be changed independently.
    if (changes.kloeId && changes.kloeId !== existing.kloeId &&
      (await tx.select({ id: actionsTable.id }).from(actionsTable)
        .where(eq(actionsTable.auditFindingId, findingId))).length) return "linked" as const;
    return (await tx.update(auditFindingsTable).set({
      ...changes, title: changes.title?.trim(), detail: changes.detail?.trim(),
    }).where(eq(auditFindingsTable.id, findingId)).returning())[0];
  });
  if (!result) return;
  if (result.value === "invalid" || result.value === "linked") {
    res.status(409).json({ error: "Evidence KLOE must match the finding; linked actions prevent changing its KLOE." }); return;
  }
  if (!result.value) { res.status(409).json({ error: "Finding changed. Refresh and try again." }); return; }
  res.json(await findingView(result.value));
});
router.post("/audits/:id/findings/:findingId", async (req, res): Promise<void> => {
  const auditId = idOf(req.params.id), findingId = idOf(req.params.findingId);
  const parsed = AddAuditFollowupBody.safeParse(req.body);
  if (!auditId || !findingId || !parsed.success || !parsed.data.assignee.trim() ||
    Object.keys(req.body ?? {}).some(k => !["title", "description", "priority", "assignee", "dueDate"].includes(k))) {
    res.status(400).json({ error: "Invalid follow-up." }); return;
  }
  const result = await managerTransaction(req, res, async tx => {
    const [finding] = await tx.select().from(auditFindingsTable)
      .where(and(eq(auditFindingsTable.id, findingId), eq(auditFindingsTable.auditId, auditId))).for("update");
    if (!finding) return null;
    return (await tx.insert(actionsTable).values({ ...parsed.data, kloeId: finding.kloeId,
      auditFindingId: finding.id, title: parsed.data.title.trim(), assignee: parsed.data.assignee.trim(),
      priority: parsed.data.priority ?? "Medium" }).returning())[0];
  });
  if (!result) return;
  if (!result.value) { res.status(404).json({ error: "Finding not found." }); return; }
  const a = result.value;
  const [k] = await db.select({ code: kloesTable.code }).from(kloesTable).where(eq(kloesTable.id, a.kloeId));
  res.status(201).json({ ...a, kloeCode: k?.code ?? "", createdAt: a.createdAt.toISOString(),
    updatedAt: a.updatedAt.toISOString(), completedAt: a.completedAt?.toISOString() ?? null });
});
export default router;
