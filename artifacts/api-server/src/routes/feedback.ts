import { Router, type IRouter } from "express";
import { and, desc, eq } from "drizzle-orm";
import {
  db,
  feedbackActionsTable,
  feedbackRecordsTable,
} from "@workspace/db";
import { reconcileLinkedSource } from "../lib/clientCrossCheck";
import {
  CreateFeedbackActionBody,
  CreateFeedbackActionParams,
  CreateFeedbackRecordBody,
  DeleteFeedbackActionParams,
  DeleteFeedbackRecordParams,
  GetFeedbackRecordParams,
  GetFeedbackRecordResponse,
  ListFeedbackRecordsQueryParams,
  ListFeedbackRecordsResponse,
  UpdateFeedbackActionBody,
  UpdateFeedbackActionParams,
  UpdateFeedbackActionResponse,
  UpdateFeedbackRecordBody,
  UpdateFeedbackRecordParams,
  UpdateFeedbackRecordResponse,
} from "@workspace/api-zod";

const router: IRouter = Router();

function serializeAction(action: typeof feedbackActionsTable.$inferSelect) {
  return {
    ...action,
    completedAt: action.completedAt?.toISOString() ?? null,
    createdAt: action.createdAt.toISOString(),
    updatedAt: action.updatedAt.toISOString(),
  };
}

async function buildRecord(record: typeof feedbackRecordsTable.$inferSelect) {
  const actions = await db
    .select()
    .from(feedbackActionsTable)
    .where(eq(feedbackActionsTable.feedbackId, record.id))
    .orderBy(feedbackActionsTable.createdAt);

  return {
    ...record,
    actions: actions.map(serializeAction),
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
  };
}

router.get("/feedback", async (req, res): Promise<void> => {
  const query = ListFeedbackRecordsQueryParams.safeParse(req.query);
  if (!query.success) {
    res.status(400).json({ error: query.error.message });
    return;
  }

  const records = await db
    .select()
    .from(feedbackRecordsTable)
    .orderBy(desc(feedbackRecordsTable.feedbackDate), desc(feedbackRecordsTable.createdAt));

  const filtered = records.filter((record) => (
    (!query.data.type || record.type === query.data.type) &&
    (!query.data.status || record.status === query.data.status) &&
    (!query.data.priority || record.priority === query.data.priority)
  ));

  res.json(ListFeedbackRecordsResponse.parse(await Promise.all(filtered.map(buildRecord))));
});

router.post("/feedback", async (req, res): Promise<void> => {
  const body = CreateFeedbackRecordBody.safeParse(req.body);
  if (!body.success) {
    res.status(400).json({ error: body.error.message });
    return;
  }

  const [record] = await db.insert(feedbackRecordsTable).values(body.data).returning();
  res.status(201).json(GetFeedbackRecordResponse.parse(await buildRecord(record)));
});

router.get("/feedback/:id", async (req, res): Promise<void> => {
  const params = GetFeedbackRecordParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }

  const [record] = await db
    .select()
    .from(feedbackRecordsTable)
    .where(eq(feedbackRecordsTable.id, params.data.id));

  if (!record) {
    res.status(404).json({ error: "Feedback record not found" });
    return;
  }

  res.json(GetFeedbackRecordResponse.parse(await buildRecord(record)));
});

router.patch("/feedback/:id", async (req, res): Promise<void> => {
  const params = UpdateFeedbackRecordParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }

  const body = UpdateFeedbackRecordBody.safeParse(req.body);
  if (!body.success) {
    res.status(400).json({ error: body.error.message });
    return;
  }

  const [record] = await db
    .update(feedbackRecordsTable)
    .set(body.data)
    .where(eq(feedbackRecordsTable.id, params.data.id))
    .returning();

  if (!record) {
    res.status(404).json({ error: "Feedback record not found" });
    return;
  }

  await reconcileLinkedSource("feedback", record.id).catch((err) =>
    req.log.error({ err }, "Saved feedback, but automatic AI review could not be reconciled"));
  res.json(UpdateFeedbackRecordResponse.parse(await buildRecord(record)));
});

router.delete("/feedback/:id", async (req, res): Promise<void> => {
  const params = DeleteFeedbackRecordParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }

  const [record] = await db
    .delete(feedbackRecordsTable)
    .where(eq(feedbackRecordsTable.id, params.data.id))
    .returning();

  if (!record) {
    res.status(404).json({ error: "Feedback record not found" });
    return;
  }

  await reconcileLinkedSource("feedback", record.id).catch((err) =>
    req.log.error({ err }, "Deleted feedback, but automatic AI review could not be reconciled"));
  res.sendStatus(204);
});

router.post("/feedback/:id/actions", async (req, res): Promise<void> => {
  const params = CreateFeedbackActionParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }

  const body = CreateFeedbackActionBody.safeParse(req.body);
  if (!body.success) {
    res.status(400).json({ error: body.error.message });
    return;
  }

  const [record] = await db
    .select({ id: feedbackRecordsTable.id })
    .from(feedbackRecordsTable)
    .where(eq(feedbackRecordsTable.id, params.data.id));
  if (!record) {
    res.status(404).json({ error: "Feedback record not found" });
    return;
  }

  const [action] = await db
    .insert(feedbackActionsTable)
    .values({
      ...body.data,
      feedbackId: params.data.id,
      completedAt: body.data.status === "Completed" ? new Date() : null,
    })
    .returning();

  await reconcileLinkedSource("feedback", params.data.id).catch((err) =>
    req.log.error({ err }, "Saved feedback action; AI review awaits manager request"));
  res.status(201).json(UpdateFeedbackActionResponse.parse(serializeAction(action)));
});

router.patch("/feedback/:id/actions/:actionId", async (req, res): Promise<void> => {
  const params = UpdateFeedbackActionParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }

  const body = UpdateFeedbackActionBody.safeParse(req.body);
  if (!body.success) {
    res.status(400).json({ error: body.error.message });
    return;
  }

  const updateData: Record<string, unknown> = { ...body.data };
  if (body.data.status !== undefined) {
    updateData.completedAt = body.data.status === "Completed" ? new Date() : null;
  }

  const [action] = await db
    .update(feedbackActionsTable)
    .set(updateData)
    .where(and(
      eq(feedbackActionsTable.id, params.data.actionId),
      eq(feedbackActionsTable.feedbackId, params.data.id),
    ))
    .returning();

  if (!action) {
    res.status(404).json({ error: "Feedback action not found" });
    return;
  }

  await reconcileLinkedSource("feedback", params.data.id).catch((err) =>
    req.log.error({ err }, "Updated feedback action; AI review awaits manager request"));
  res.json(UpdateFeedbackActionResponse.parse(serializeAction(action)));
});

router.delete("/feedback/:id/actions/:actionId", async (req, res): Promise<void> => {
  const params = DeleteFeedbackActionParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }

  const [action] = await db
    .delete(feedbackActionsTable)
    .where(and(
      eq(feedbackActionsTable.id, params.data.actionId),
      eq(feedbackActionsTable.feedbackId, params.data.id),
    ))
    .returning();

  if (!action) {
    res.status(404).json({ error: "Feedback action not found" });
    return;
  }

  await reconcileLinkedSource("feedback", params.data.id).catch((err) =>
    req.log.error({ err }, "Deleted feedback action; AI review awaits manager request"));
  res.sendStatus(204);
});

export default router;