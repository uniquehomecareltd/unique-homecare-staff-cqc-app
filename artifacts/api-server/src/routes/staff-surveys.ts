import { Router, type IRouter } from "express";
import { eq, and } from "drizzle-orm";
import { randomBytes } from "crypto";
import { db, staffSurveysTable, staffSurveyAnswersTable } from "@workspace/db";
import {
  CreateStaffSurveyBody,
  GetStaffSurveyParams,
  UpdateStaffSurveyParams,
  UpdateStaffSurveyBody,
  DeleteStaffSurveyParams,
  SaveStaffSurveyAnswersParams,
  SaveStaffSurveyAnswersBody,
  SubmitStaffSurveyResponseBody,
} from "@workspace/api-zod";

const router: IRouter = Router();

const TOTAL_QUESTIONS = 25;

function fmt(d: Date) { return d.toISOString(); }

function normalizeSupervisorName(value: string | null | undefined): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  const cleaned = value.trim().replace(/\s+/g, " ");
  return cleaned.length > 0 ? cleaned : null;
}

async function buildDetail(s: typeof staffSurveysTable.$inferSelect) {
  const answers = await db.select().from(staffSurveyAnswersTable).where(eq(staffSurveyAnswersTable.surveyId, s.id));
  return {
    ...s,
    answers: answers.map(a => ({ ...a, createdAt: fmt(a.createdAt), updatedAt: fmt(a.updatedAt) })),
    createdAt: fmt(s.createdAt),
    updatedAt: fmt(s.updatedAt),
  };
}

async function buildSummary(s: typeof staffSurveysTable.$inferSelect) {
  const answers = await db.select().from(staffSurveyAnswersTable).where(eq(staffSurveyAnswersTable.surveyId, s.id));
  return {
    ...s,
    answeredCount: answers.filter(a => a.rating != null || (a.notes && a.notes.trim())).length,
    totalQuestions: TOTAL_QUESTIONS,
    createdAt: fmt(s.createdAt),
    updatedAt: fmt(s.updatedAt),
  };
}

// GET /staff-surveys
router.get("/staff-surveys", async (req, res): Promise<void> => {
  const rows = await db.select().from(staffSurveysTable).orderBy(staffSurveysTable.updatedAt);
  const result = await Promise.all(rows.map(buildSummary));
  res.json(result);
});

// POST /staff-surveys
router.post("/staff-surveys", async (req, res): Promise<void> => {
  const parsed = CreateStaffSurveyBody.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: parsed.error.message }); return; }
  const token = randomBytes(24).toString("hex");
  const supervisorName = normalizeSupervisorName(parsed.data.supervisorName);
  const [row] = await db.insert(staffSurveysTable).values({
    ...parsed.data,
    ...(supervisorName !== undefined ? { supervisorName } : {}),
    token,
  }).returning();
  res.status(201).json(await buildDetail(row));
});

// GET /staff-surveys/:id
router.get("/staff-surveys/:id", async (req, res): Promise<void> => {
  const raw = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const params = GetStaffSurveyParams.safeParse({ id: raw });
  if (!params.success) { res.status(400).json({ error: params.error.message }); return; }
  const [row] = await db.select().from(staffSurveysTable).where(eq(staffSurveysTable.id, params.data.id));
  if (!row) { res.status(404).json({ error: "Not found" }); return; }
  res.json(await buildDetail(row));
});

// PATCH /staff-surveys/:id
router.patch("/staff-surveys/:id", async (req, res): Promise<void> => {
  const raw = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const params = UpdateStaffSurveyParams.safeParse({ id: raw });
  if (!params.success) { res.status(400).json({ error: params.error.message }); return; }
  const body = UpdateStaffSurveyBody.safeParse(req.body);
  if (!body.success) { res.status(400).json({ error: body.error.message }); return; }
  const update: Record<string, unknown> = {};
  for (const k of ["staffName","staffRole","supervisorName","surveyType","status","overallNotes","agreedActions","nextReviewDate"] as const) {
    if (body.data[k] !== undefined) {
      update[k] = k === "supervisorName" ? normalizeSupervisorName(body.data[k]) : body.data[k];
    }
  }
  const [row] = await db.update(staffSurveysTable).set(update).where(eq(staffSurveysTable.id, params.data.id)).returning();
  if (!row) { res.status(404).json({ error: "Not found" }); return; }
  res.json(await buildSummary(row));
});

// DELETE /staff-surveys/:id
router.delete("/staff-surveys/:id", async (req, res): Promise<void> => {
  const raw = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const params = DeleteStaffSurveyParams.safeParse({ id: raw });
  if (!params.success) { res.status(400).json({ error: params.error.message }); return; }
  await db.delete(staffSurveyAnswersTable).where(eq(staffSurveyAnswersTable.surveyId, params.data.id));
  const [row] = await db.delete(staffSurveysTable).where(eq(staffSurveysTable.id, params.data.id)).returning();
  if (!row) { res.status(404).json({ error: "Not found" }); return; }
  res.sendStatus(204);
});

// PUT /staff-surveys/:id/answers
router.put("/staff-surveys/:id/answers", async (req, res): Promise<void> => {
  const raw = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const params = SaveStaffSurveyAnswersParams.safeParse({ id: raw });
  if (!params.success) { res.status(400).json({ error: params.error.message }); return; }
  const body = SaveStaffSurveyAnswersBody.safeParse(req.body);
  if (!body.success) { res.status(400).json({ error: body.error.message }); return; }
  const [survey] = await db.select().from(staffSurveysTable).where(eq(staffSurveysTable.id, params.data.id));
  if (!survey) { res.status(404).json({ error: "Not found" }); return; }
  for (const ans of body.data.answers) {
    const [existing] = await db.select().from(staffSurveyAnswersTable).where(
      and(
        eq(staffSurveyAnswersTable.surveyId, params.data.id),
        eq(staffSurveyAnswersTable.section, ans.section),
        eq(staffSurveyAnswersTable.questionKey, ans.questionKey)
      )
    );
    if (existing) {
      await db.update(staffSurveyAnswersTable).set({ rating: ans.rating ?? null, notes: ans.notes ?? null }).where(eq(staffSurveyAnswersTable.id, existing.id));
    } else {
      await db.insert(staffSurveyAnswersTable).values({ surveyId: params.data.id, section: ans.section, questionKey: ans.questionKey, rating: ans.rating ?? null, notes: ans.notes ?? null });
    }
  }
  const [updated] = await db.select().from(staffSurveysTable).where(eq(staffSurveysTable.id, params.data.id));
  res.json(await buildDetail(updated));
});

// GET /staff-surveys/respond/:token — public, no auth required
router.get("/staff-surveys/respond/:token", async (req, res): Promise<void> => {
  const token = Array.isArray(req.params.token) ? req.params.token[0] : req.params.token;
  const [row] = await db.select().from(staffSurveysTable).where(eq(staffSurveysTable.token, token));
  if (!row) { res.status(404).json({ error: "Survey not found" }); return; }
  res.json(await buildDetail(row));
});

// POST /staff-surveys/respond/:token — public, no auth required
router.post("/staff-surveys/respond/:token", async (req, res): Promise<void> => {
  const token = Array.isArray(req.params.token) ? req.params.token[0] : req.params.token;
  const [survey] = await db.select().from(staffSurveysTable).where(eq(staffSurveysTable.token, token));
  if (!survey) { res.status(404).json({ error: "Survey not found" }); return; }
  if (survey.status === "complete") { res.status(409).json({ error: "This survey has already been submitted" }); return; }

  const body = SubmitStaffSurveyResponseBody.safeParse(req.body);
  if (!body.success) { res.status(400).json({ error: body.error.message }); return; }

  for (const ans of body.data.answers) {
    const [existing] = await db.select().from(staffSurveyAnswersTable).where(
      and(
        eq(staffSurveyAnswersTable.surveyId, survey.id),
        eq(staffSurveyAnswersTable.section, ans.section),
        eq(staffSurveyAnswersTable.questionKey, ans.questionKey)
      )
    );
    if (existing) {
      await db.update(staffSurveyAnswersTable).set({ rating: ans.rating ?? null, notes: ans.notes ?? null }).where(eq(staffSurveyAnswersTable.id, existing.id));
    } else {
      await db.insert(staffSurveyAnswersTable).values({ surveyId: survey.id, section: ans.section, questionKey: ans.questionKey, rating: ans.rating ?? null, notes: ans.notes ?? null });
    }
  }

  const [updated] = body.data.complete
    ? await db
      .update(staffSurveysTable)
      .set({ status: "complete" })
      .where(eq(staffSurveysTable.id, survey.id))
      .returning()
    : await db.select().from(staffSurveysTable).where(eq(staffSurveysTable.id, survey.id));
  res.json(await buildDetail(updated));
});

export default router;
