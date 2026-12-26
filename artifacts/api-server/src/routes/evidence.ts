import { Router, type IRouter } from "express";
import { eq } from "drizzle-orm";
import { db, evidenceTable, kloesTable } from "@workspace/db";
import {
  ListEvidenceQueryParams,
  CreateEvidenceBody,
  UpdateEvidenceParams,
  UpdateEvidenceBody,
  DeleteEvidenceParams,
} from "@workspace/api-zod";
import { managerOnly } from "../middlewares/managerOnly";
import { loadReviewDecisionSets } from "../lib/dataReview";

const router: IRouter = Router();
router.use("/evidence", managerOnly);

router.get("/evidence", async (req, res): Promise<void> => {
  const query = ListEvidenceQueryParams.safeParse(req.query);
  if (!query.success) {
    res.status(400).json({ error: query.error.message });
    return;
  }
  const includeArchived = req.query.includeArchived === "true";

  const [allRows, decisions] = await Promise.all([
    query.data.kloeId
      ? db
          .select()
          .from(evidenceTable)
          .where(eq(evidenceTable.kloeId, query.data.kloeId))
          .orderBy(evidenceTable.createdAt)
      : db.select().from(evidenceTable).orderBy(evidenceTable.createdAt),
    loadReviewDecisionSets(),
  ]);

  const rows = includeArchived
    ? allRows
    : allRows.filter((e) => !decisions.archived.evidence.has(e.id));

  const result = await Promise.all(
    rows.map(async (e) => {
      const [kloe] = await db
        .select({ code: kloesTable.code })
        .from(kloesTable)
        .where(eq(kloesTable.id, e.kloeId));
      return {
        ...e,
        kloeCode: kloe?.code ?? "",
        archived: decisions.archived.evidence.has(e.id),
        createdAt: e.createdAt.toISOString(),
        updatedAt: e.updatedAt.toISOString(),
      };
    })
  );

  res.json(result);
});

router.post("/evidence", async (req, res): Promise<void> => {
  const parsed = CreateEvidenceBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }

  const [row] = await db.insert(evidenceTable).values(parsed.data).returning();

  const [kloe] = await db
    .select({ code: kloesTable.code })
    .from(kloesTable)
    .where(eq(kloesTable.id, row.kloeId));

  res.status(201).json({
    ...row,
    kloeCode: kloe?.code ?? "",
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  });
});

router.patch("/evidence/:id", async (req, res): Promise<void> => {
  const raw = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const params = UpdateEvidenceParams.safeParse({ id: raw });
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }

  const body = UpdateEvidenceBody.safeParse(req.body);
  if (!body.success) {
    res.status(400).json({ error: body.error.message });
    return;
  }

  const updateData: Record<string, unknown> = {};
  if (body.data.title !== undefined) updateData.title = body.data.title;
  if (body.data.description !== undefined) updateData.description = body.data.description;
  if (body.data.evidenceType !== undefined) updateData.evidenceType = body.data.evidenceType;

  const [row] = await db
    .update(evidenceTable)
    .set(updateData)
    .where(eq(evidenceTable.id, params.data.id))
    .returning();

  if (!row) {
    res.status(404).json({ error: "Evidence not found" });
    return;
  }

  const [kloe] = await db
    .select({ code: kloesTable.code })
    .from(kloesTable)
    .where(eq(kloesTable.id, row.kloeId));

  res.json({
    ...row,
    kloeCode: kloe?.code ?? "",
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  });
});

router.delete("/evidence/:id", async (req, res): Promise<void> => {
  const raw = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const params = DeleteEvidenceParams.safeParse({ id: raw });
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }

  const [row] = await db
    .delete(evidenceTable)
    .where(eq(evidenceTable.id, params.data.id))
    .returning();

  if (!row) {
    res.status(404).json({ error: "Evidence not found" });
    return;
  }

  res.sendStatus(204);
});

export default router;
