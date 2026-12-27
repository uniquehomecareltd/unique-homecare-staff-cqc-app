import { Router, type IRouter } from "express";
import { and, eq } from "drizzle-orm";
import { randomBytes } from "crypto";
import { db, familySurveysTable } from "@workspace/db";
import { reconcileLinkedSource } from "../lib/clientCrossCheck";
import {
  CreateFamilySurveyBody,
  GetFamilySurveyParams,
  DeleteFamilySurveyParams,
  GetFamilySurveyByTokenParams,
  SubmitFamilySurveyParams,
  SubmitFamilySurveyBody,
} from "@workspace/api-zod";

const router: IRouter = Router();

function fmt(d: Date | null | undefined) { return d ? d.toISOString() : null; }

function shape(s: typeof familySurveysTable.$inferSelect) {
  return {
    ...s,
    submittedAt: fmt(s.submittedAt),
    createdAt: s.createdAt.toISOString(),
    updatedAt: s.updatedAt.toISOString(),
  };
}

// GET /family-surveys
router.get("/family-surveys", async (_req, res): Promise<void> => {
  const rows = await db.select().from(familySurveysTable).orderBy(familySurveysTable.createdAt);
  res.json(rows.map(shape));
});

// POST /family-surveys
router.post("/family-surveys", async (req, res): Promise<void> => {
  const parsed = CreateFamilySurveyBody.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: parsed.error.message }); return; }
  const token = randomBytes(16).toString("hex");
  const [row] = await db.insert(familySurveysTable).values({ ...parsed.data, token }).returning();
  res.status(201).json(shape(row));
});

// GET /family-surveys/:id
router.get("/family-surveys/:id", async (req, res): Promise<void> => {
  const raw = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const params = GetFamilySurveyParams.safeParse({ id: raw });
  if (!params.success) { res.status(400).json({ error: params.error.message }); return; }
  const [row] = await db.select().from(familySurveysTable).where(eq(familySurveysTable.id, params.data.id));
  if (!row) { res.status(404).json({ error: "Not found" }); return; }
  res.json(shape(row));
});

// DELETE /family-surveys/:id
router.delete("/family-surveys/:id", async (req, res): Promise<void> => {
  const raw = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const params = DeleteFamilySurveyParams.safeParse({ id: raw });
  if (!params.success) { res.status(400).json({ error: params.error.message }); return; }
  const [row] = await db.delete(familySurveysTable).where(eq(familySurveysTable.id, params.data.id)).returning();
  if (!row) { res.status(404).json({ error: "Not found" }); return; }
  await reconcileLinkedSource("familySurveys", row.id).catch((err) =>
    req.log.error({ err }, "Deleted family response; AI review awaits manager request"));
  res.sendStatus(204);
});

// GET /family-surveys/respond/:token
router.get("/family-surveys/respond/:token", async (req, res): Promise<void> => {
  const raw = Array.isArray(req.params.token) ? req.params.token[0] : req.params.token;
  const params = GetFamilySurveyByTokenParams.safeParse({ token: raw });
  if (!params.success) { res.status(400).json({ error: params.error.message }); return; }
  const [row] = await db.select().from(familySurveysTable).where(eq(familySurveysTable.token, params.data.token));
  if (!row) { res.status(404).json({ error: "Survey not found" }); return; }
  res.json(shape(row));
});

// POST /family-surveys/respond/:token
router.post("/family-surveys/respond/:token", async (req, res): Promise<void> => {
  const raw = Array.isArray(req.params.token) ? req.params.token[0] : req.params.token;
  const params = SubmitFamilySurveyParams.safeParse({ token: raw });
  if (!params.success) { res.status(400).json({ error: params.error.message }); return; }
  const body = SubmitFamilySurveyBody.safeParse(req.body);
  if (!body.success) { res.status(400).json({ error: body.error.message }); return; }
  const [existing] = await db.select().from(familySurveysTable).where(eq(familySurveysTable.token, params.data.token));
  if (!existing) { res.status(404).json({ error: "Survey not found" }); return; }
  if (existing.status === "submitted") { res.status(409).json({ error: "Already submitted" }); return; }
  const [row] = await db.update(familySurveysTable).set({
    ...body.data,
    status: "submitted",
    submittedAt: new Date(),
  }).where(and(
    eq(familySurveysTable.token, params.data.token),
    eq(familySurveysTable.status, "pending"),
  )).returning();
  if (!row) {
    res.status(409).json({ error: "Already submitted" });
    return;
  }
  await reconcileLinkedSource("familySurveys", row.id).catch((err) =>
    req.log.error({ err }, "Submitted family response; AI review awaits manager request"));
  res.json(shape(row));
});

export default router;
