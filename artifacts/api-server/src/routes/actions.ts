import { Router, type IRouter } from "express";
import { and, eq } from "drizzle-orm";
import { db, actionsTable, kloesTable, auditFindingsTable, usersTable } from "@workspace/db";
import { managerOnly } from "../middlewares/managerOnly";
import { loadReviewDecisionSets } from "../lib/dataReview";
import {
  ListActionsQueryParams,
  CreateActionBody,
  BulkCreateActionsBody,
  UpdateActionParams,
  UpdateActionBody,
  DeleteActionParams,
} from "@workspace/api-zod";

const router: IRouter = Router();
router.use("/actions", managerOnly);
// Audit-linked descriptions can contain confidential review narratives. Keep
// ordinary staff tasks accessible, but never expose manager audit follow-ups.
router.use("/actions/:id", async (req, res, next): Promise<void> => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) { next(); return; }
  const [action] = await db.select({ auditFindingId: actionsTable.auditFindingId })
    .from(actionsTable).where(eq(actionsTable.id, id));
  if (action?.auditFindingId) { await managerOnly(req, res, next); return; }
  next();
});

router.get("/actions", async (req, res): Promise<void> => {
  const query = ListActionsQueryParams.safeParse(req.query);
  if (!query.success) {
    res.status(400).json({ error: query.error.message });
    return;
  }

  let rows;
  if (query.data.kloeId && query.data.status) {
    rows = await db
      .select()
      .from(actionsTable)
      .where(
        and(
          eq(actionsTable.kloeId, query.data.kloeId),
          eq(actionsTable.status, query.data.status)
        )
      )
      .orderBy(actionsTable.createdAt);
  } else if (query.data.kloeId) {
    rows = await db
      .select()
      .from(actionsTable)
      .where(eq(actionsTable.kloeId, query.data.kloeId))
      .orderBy(actionsTable.createdAt);
  } else if (query.data.status) {
    rows = await db
      .select()
      .from(actionsTable)
      .where(eq(actionsTable.status, query.data.status))
      .orderBy(actionsTable.createdAt);
  } else {
    rows = await db.select().from(actionsTable).orderBy(actionsTable.createdAt);
  }

  const includeArchived = req.query.includeArchived === "true";
  const [decisions, [actor]] = await Promise.all([
    loadReviewDecisionSets(),
    db.select({ role: usersTable.role }).from(usersTable).where(eq(usersTable.id, req.user!.id)),
  ]);
  if (!includeArchived) rows = rows.filter(a => !decisions.archived.action.has(a.id));
  if (actor?.role !== "admin") rows = rows.filter(a => !a.auditFindingId);
  const result = await Promise.all(
    rows.map(async (a) => {
      const [kloe] = await db
        .select({ code: kloesTable.code })
        .from(kloesTable)
        .where(eq(kloesTable.id, a.kloeId));
      const [finding] = a.auditFindingId ? await db.select({ auditId: auditFindingsTable.auditId })
        .from(auditFindingsTable).where(eq(auditFindingsTable.id, a.auditFindingId)) : [];
      return {
        ...a,
        auditId: finding?.auditId ?? null,
        kloeCode: kloe?.code ?? "",
        archived: decisions.archived.action.has(a.id),
        createdAt: a.createdAt.toISOString(),
        updatedAt: a.updatedAt.toISOString(),
        completedAt: a.completedAt ? a.completedAt.toISOString() : null,
      };
    })
  );

  res.json(result);
});

router.post("/actions", async (req, res): Promise<void> => {
  const parsed = CreateActionBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }

  const [row] = await db.insert(actionsTable).values(parsed.data).returning();

  const [kloe] = await db
    .select({ code: kloesTable.code })
    .from(kloesTable)
    .where(eq(kloesTable.id, row.kloeId));

  res.status(201).json({
    ...row,
    kloeCode: kloe?.code ?? "",
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    completedAt: row.completedAt ? row.completedAt.toISOString() : null,
  });
});

router.post("/actions/bulk", async (req, res): Promise<void> => {
  const parsed = BulkCreateActionsBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }

  const rows = await db.transaction(async (tx) =>
    tx.insert(actionsTable).values(parsed.data.actions).returning()
  );

  const kloeIds = [...new Set(rows.map((row) => row.kloeId))];
  const kloeCodes = new Map(
    await Promise.all(
      kloeIds.map(async (kloeId) => {
        const [kloe] = await db
          .select({ id: kloesTable.id, code: kloesTable.code })
          .from(kloesTable)
          .where(eq(kloesTable.id, kloeId));
        return [kloeId, kloe?.code ?? ""] as const;
      })
    )
  );

  res.status(201).json(
    rows.map((row) => ({
      ...row,
      kloeCode: kloeCodes.get(row.kloeId) ?? "",
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      completedAt: row.completedAt ? row.completedAt.toISOString() : null,
    }))
  );
});

router.patch("/actions/:id", async (req, res): Promise<void> => {
  const raw = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const params = UpdateActionParams.safeParse({ id: raw });
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }

  const body = UpdateActionBody.safeParse(req.body);
  if (!body.success) {
    res.status(400).json({ error: body.error.message });
    return;
  }

  const updateData: Record<string, unknown> = {};
  if (body.data.title !== undefined) updateData.title = body.data.title;
  if (body.data.description !== undefined) updateData.description = body.data.description;
  if (body.data.priority !== undefined) updateData.priority = body.data.priority;
  if (body.data.status !== undefined) updateData.status = body.data.status;
  if (body.data.assignee !== undefined) updateData.assignee = body.data.assignee;
  if (body.data.dueDate !== undefined) updateData.dueDate = body.data.dueDate;
  if (body.data.completedAt !== undefined) {
    updateData.completedAt = body.data.completedAt ? new Date(body.data.completedAt) : null;
  }

  const [row] = await db
    .update(actionsTable)
    .set(updateData)
    .where(eq(actionsTable.id, params.data.id))
    .returning();

  if (!row) {
    res.status(404).json({ error: "Action not found" });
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
    completedAt: row.completedAt ? row.completedAt.toISOString() : null,
  });
});

router.delete("/actions/:id", async (req, res): Promise<void> => {
  const raw = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const params = DeleteActionParams.safeParse({ id: raw });
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }

  const [row] = await db
    .delete(actionsTable)
    .where(eq(actionsTable.id, params.data.id))
    .returning();

  if (!row) {
    res.status(404).json({ error: "Action not found" });
    return;
  }

  res.sendStatus(204);
});

export default router;
