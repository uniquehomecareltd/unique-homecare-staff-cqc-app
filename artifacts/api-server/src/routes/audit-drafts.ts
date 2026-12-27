import { Router, type IRouter, type Request, type Response } from "express";
import { eq } from "drizzle-orm";
import { auditDraftSettingsTable, auditDraftsTable } from "@workspace/db";
import { SetAuditDraftSettingsBody, EditAuditDraftBody, DecideAuditDraftBody,
  ListAuditDraftsResponse, EditAuditDraftResponse, DecideAuditDraftResponse } from "@workspace/api-zod";
import { managerOnly } from "../middlewares/managerOnly";
import { AuditDraftError, auditDraftTransaction, auditDraftWorkspace, auditDraftView,
  decideAuditDraft } from "../lib/auditDrafts";

const router: IRouter = Router();
router.use("/audit-drafts", managerOnly);
const handle = (fn: (req: Request, res: Response) => Promise<void>) =>
  async (req: Request, res: Response) => {
    try { await fn(req, res); }
    catch (e) {
      if (e instanceof AuditDraftError) { res.status(e.status).json({ error: e.message }); return; }
      throw e;
    }
  };
const idOf = (value: unknown) => {
  if (typeof value !== "string" || !/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(Number(value)))
    throw new AuditDraftError(400, "Invalid draft ID.");
  return Number(value);
};
router.get("/audit-drafts", handle(async (req, res) => {
  res.json(ListAuditDraftsResponse.parse(await auditDraftTransaction(req.user!.id, auditDraftWorkspace)));
}));
router.put("/audit-drafts", handle(async (req, res) => {
  const parsed = SetAuditDraftSettingsBody.strict().safeParse(req.body);
  if (!parsed.success) throw new AuditDraftError(400, "Invalid draft settings.");
  const result = await auditDraftTransaction(req.user!.id, async (tx, managers) => {
    const [previous] = await tx.select().from(auditDraftSettingsTable).where(eq(auditDraftSettingsTable.id, 1));
    if ((previous?.version ?? 0) !== parsed.data.version)
      throw new AuditDraftError(409, "Draft settings changed. Refresh and try again.");
    const values = { enabled: parsed.data.enabled, version: parsed.data.version + 1, acknowledgedBy: req.user!.id };
    await tx.insert(auditDraftSettingsTable).values({ id: 1, ...values })
      .onConflictDoUpdate({ target: auditDraftSettingsTable.id, set: values });
    return auditDraftWorkspace(tx, managers);
  });
  res.json(ListAuditDraftsResponse.parse(result));
}));
router.patch("/audit-drafts/:id", handle(async (req, res) => {
  const id = idOf(req.params.id);
  const parsed = EditAuditDraftBody.strict().safeParse(req.body);
  if (!parsed.success) throw new AuditDraftError(400, "Invalid draft edits.");
  const data = parsed.data;
  const result = await auditDraftTransaction(req.user!.id, async tx => {
    const [draft] = await tx.select().from(auditDraftsTable).where(eq(auditDraftsTable.id, id)).for("update");
    if (!draft) throw new AuditDraftError(404, "Draft not found.");
    const edits = new Map(data.findings.map(f => [f.key, f]));
    if (edits.size !== draft.findings.length || edits.size !== data.findings.length ||
        draft.findings.some(f => !edits.has(f.key)))
      throw new AuditDraftError(400, "Every original finding must be retained; use selection to exclude one.");
    const findings = draft.findings.map(f => {
      const edit = edits.get(f.key)!;
      return { ...f, title: edit.title.trim(), detail: edit.detail.trim(), selected: edit.selected };
    });
    // Retry a successfully saved edit without duplicating it or clobbering a
    // later change. Original summaries and source hashes are never client-owned.
    if (draft.status !== "draft") throw new AuditDraftError(409, "This draft has already been decided.");
    if (draft.title === data.title.trim() && draft.notes === data.notes &&
        JSON.stringify(draft.findings) === JSON.stringify(findings)) return auditDraftView(draft);
    if (draft.revision !== data.revision) throw new AuditDraftError(409, "Draft changed. Reload before editing.");
    return auditDraftView((await tx.update(auditDraftsTable).set({ title: data.title.trim(),
      notes: data.notes, findings, revision: draft.revision + 1 })
      .where(eq(auditDraftsTable.id, id)).returning())[0]);
  });
  res.json(EditAuditDraftResponse.parse(result));
}));
router.post("/audit-drafts/:id", handle(async (req, res) => {
  const id = idOf(req.params.id);
  const parsed = DecideAuditDraftBody.strict().safeParse(req.body);
  if (!parsed.success) throw new AuditDraftError(400, "Invalid decision.");
  const result = await auditDraftTransaction(req.user!.id, (tx, managers) =>
    decideAuditDraft(tx, managers, req.user!.id, id, parsed.data.decision, parsed.data.revision));
  res.json(DecideAuditDraftResponse.parse(result));
}));
export default router;