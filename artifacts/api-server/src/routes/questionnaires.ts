import { Router, type IRouter } from "express";
import { eq, and } from "drizzle-orm";
import { randomBytes } from "crypto";
import {
  db,
  kloesTable,
  domainsTable,
  kloeQuestionsTable,
  questionnairesTable,
  questionnaireAnswersTable,
  questionnaireEvidenceFilesTable,
} from "@workspace/db";
import {
  ListKloeQuestionsQueryParams,
  ListQuestionnairesQueryParams,
  CreateQuestionnaireBody,
  GetQuestionnaireParams,
  UpdateQuestionnaireParams,
  UpdateQuestionnaireBody,
  DeleteQuestionnaireParams,
  SaveQuestionnaireAnswersParams,
  SaveQuestionnaireAnswersBody,
  ListQuestionnaireEvidenceFilesParams,
  ListQuestionnaireEvidenceFilesQueryParams,
  SaveQuestionnaireEvidenceFileParams,
  SaveQuestionnaireEvidenceFileBody,
  DeleteQuestionnaireEvidenceFileParams,
  GetEvidenceFileDownloadUrlParams,
} from "@workspace/api-zod";
import { ObjectStorageService, isPersonnelObjectPath } from "../lib/objectStorage";
import { managerOnly } from "../middlewares/managerOnly";

const router: IRouter = Router();

function formatTs(d: Date) {
  return d.toISOString();
}

async function buildQuestionnaireDetail(q: typeof questionnairesTable.$inferSelect) {
  const [kloe] = await db.select().from(kloesTable).where(eq(kloesTable.id, q.kloeId));
  const [domain] = kloe
    ? await db.select().from(domainsTable).where(eq(domainsTable.id, kloe.domainId))
    : [undefined];
  const questions = await db
    .select()
    .from(kloeQuestionsTable)
    .where(eq(kloeQuestionsTable.kloeId, q.kloeId))
    .orderBy(kloeQuestionsTable.sortOrder);
  const answers = await db
    .select()
    .from(questionnaireAnswersTable)
    .where(eq(questionnaireAnswersTable.questionnaireId, q.id));

  return {
    ...q,
    kloeCode: kloe?.code ?? "",
    kloeDomainName: domain?.name ?? "",
    kloeQuestion: kloe?.question ?? "",
    questions: questions.map((qq) => ({ ...qq, createdAt: formatTs(qq.createdAt) })),
    answers: answers.map((a) => ({
      ...a,
      createdAt: formatTs(a.createdAt),
      updatedAt: formatTs(a.updatedAt),
    })),
    createdAt: formatTs(q.createdAt),
    updatedAt: formatTs(q.updatedAt),
  };
}

async function buildQuestionnaireSummary(q: typeof questionnairesTable.$inferSelect) {
  const [kloe] = await db.select().from(kloesTable).where(eq(kloesTable.id, q.kloeId));
  const [domain] = kloe
    ? await db.select().from(domainsTable).where(eq(domainsTable.id, kloe.domainId))
    : [undefined];
  const totalQuestions = await db
    .select()
    .from(kloeQuestionsTable)
    .where(eq(kloeQuestionsTable.kloeId, q.kloeId));
  const answers = await db
    .select()
    .from(questionnaireAnswersTable)
    .where(eq(questionnaireAnswersTable.questionnaireId, q.id));
  const answeredQuestions = answers.filter((a) => a.response != null).length;

  return {
    ...q,
    kloeCode: kloe?.code ?? "",
    kloeDomainName: domain?.name ?? "",
    kloeQuestion: kloe?.question ?? "",
    totalQuestions: totalQuestions.length,
    answeredQuestions,
    createdAt: formatTs(q.createdAt),
    updatedAt: formatTs(q.updatedAt),
  };
}

// GET /kloe-questions
router.get("/kloe-questions", managerOnly, async (req, res): Promise<void> => {
  const query = ListKloeQuestionsQueryParams.safeParse(req.query);
  if (!query.success) {
    res.status(400).json({ error: query.error.message });
    return;
  }
  const rows = query.data.kloeId
    ? await db
        .select()
        .from(kloeQuestionsTable)
        .where(eq(kloeQuestionsTable.kloeId, query.data.kloeId))
        .orderBy(kloeQuestionsTable.sortOrder)
    : await db.select().from(kloeQuestionsTable).orderBy(kloeQuestionsTable.kloeId, kloeQuestionsTable.sortOrder);
  res.json(rows.map((q) => ({ ...q, createdAt: formatTs(q.createdAt) })));
});

// GET /questionnaires
router.get("/questionnaires", managerOnly, async (req, res): Promise<void> => {
  const query = ListQuestionnairesQueryParams.safeParse(req.query);
  if (!query.success) {
    res.status(400).json({ error: query.error.message });
    return;
  }
  const rows = query.data.kloeId
    ? await db
        .select()
        .from(questionnairesTable)
        .where(eq(questionnairesTable.kloeId, query.data.kloeId))
        .orderBy(questionnairesTable.updatedAt)
    : await db.select().from(questionnairesTable).orderBy(questionnairesTable.updatedAt);
  const result = await Promise.all(rows.map(buildQuestionnaireSummary));
  res.json(result);
});

// POST /questionnaires
router.post("/questionnaires", managerOnly, async (req, res): Promise<void> => {
  const parsed = CreateQuestionnaireBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const shareToken = randomBytes(16).toString("hex");
  const [row] = await db.insert(questionnairesTable).values({ ...parsed.data, shareToken }).returning();
  res.status(201).json(await buildQuestionnaireDetail(row));
});

// GET /questionnaires/public/:token  — must be before /:id to avoid "public" matching as an id
router.get("/questionnaires/public/:token", async (req, res): Promise<void> => {
  const token = Array.isArray(req.params.token) ? req.params.token[0] : req.params.token;
  const [row] = await db.select().from(questionnairesTable).where(eq(questionnairesTable.shareToken, token));
  if (!row) {
    res.status(404).json({ error: "Questionnaire not found" });
    return;
  }
  res.json(await buildQuestionnaireDetail(row));
});

// PUT /questionnaires/public/:token/answers  — must be before /:id/answers
router.put("/questionnaires/public/:token/answers", async (req, res): Promise<void> => {
  const token = Array.isArray(req.params.token) ? req.params.token[0] : req.params.token;
  const [questionnaire] = await db.select().from(questionnairesTable).where(eq(questionnairesTable.shareToken, token));
  if (!questionnaire) {
    res.status(404).json({ error: "Questionnaire not found" });
    return;
  }
  const body = SaveQuestionnaireAnswersBody.safeParse(req.body);
  if (!body.success) {
    res.status(400).json({ error: body.error.message });
    return;
  }
  for (const answer of body.data.answers) {
    const [existing] = await db
      .select()
      .from(questionnaireAnswersTable)
      .where(
        and(
          eq(questionnaireAnswersTable.questionnaireId, questionnaire.id),
          eq(questionnaireAnswersTable.questionId, answer.questionId)
        )
      );
    if (existing) {
      await db
        .update(questionnaireAnswersTable)
        .set({ response: answer.response ?? null, evidenceNotes: answer.evidenceNotes ?? null, actionsRequired: answer.actionsRequired ?? null })
        .where(eq(questionnaireAnswersTable.id, existing.id));
    } else {
      await db.insert(questionnaireAnswersTable).values({
        questionnaireId: questionnaire.id,
        questionId: answer.questionId,
        response: answer.response ?? null,
        evidenceNotes: answer.evidenceNotes ?? null,
        actionsRequired: answer.actionsRequired ?? null,
      });
    }
  }
  const [updated] = await db.select().from(questionnairesTable).where(eq(questionnairesTable.id, questionnaire.id));
  res.json(await buildQuestionnaireDetail(updated));
});

// GET /questionnaires/:id
router.get("/questionnaires/:id", managerOnly, async (req, res): Promise<void> => {
  const raw = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const params = GetQuestionnaireParams.safeParse({ id: raw });
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const [row] = await db
    .select()
    .from(questionnairesTable)
    .where(eq(questionnairesTable.id, params.data.id));
  if (!row) {
    res.status(404).json({ error: "Questionnaire not found" });
    return;
  }
  res.json(await buildQuestionnaireDetail(row));
});

// PATCH /questionnaires/:id
router.patch("/questionnaires/:id", managerOnly, async (req, res): Promise<void> => {
  const raw = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const params = UpdateQuestionnaireParams.safeParse({ id: raw });
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const body = UpdateQuestionnaireBody.safeParse(req.body);
  if (!body.success) {
    res.status(400).json({ error: body.error.message });
    return;
  }
  const updateData: Record<string, unknown> = {};
  if (body.data.status !== undefined) updateData.status = body.data.status;
  if (body.data.completedBy !== undefined) updateData.completedBy = body.data.completedBy;
  if (body.data.notes !== undefined) updateData.notes = body.data.notes;
  if (body.data.overallRating !== undefined) updateData.overallRating = body.data.overallRating;

  const [row] = await db
    .update(questionnairesTable)
    .set(updateData)
    .where(eq(questionnairesTable.id, params.data.id))
    .returning();
  if (!row) {
    res.status(404).json({ error: "Questionnaire not found" });
    return;
  }
  res.json(await buildQuestionnaireSummary(row));
});

// DELETE /questionnaires/:id
router.delete("/questionnaires/:id", managerOnly, async (req, res): Promise<void> => {
  const raw = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const params = DeleteQuestionnaireParams.safeParse({ id: raw });
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  await db
    .delete(questionnaireAnswersTable)
    .where(eq(questionnaireAnswersTable.questionnaireId, params.data.id));
  const [row] = await db
    .delete(questionnairesTable)
    .where(eq(questionnairesTable.id, params.data.id))
    .returning();
  if (!row) {
    res.status(404).json({ error: "Questionnaire not found" });
    return;
  }
  res.sendStatus(204);
});

const objectStorageService = new ObjectStorageService();

function formatEvidenceFile(f: typeof questionnaireEvidenceFilesTable.$inferSelect) {
  return { ...f, createdAt: formatTs(f.createdAt) };
}

// GET /questionnaires/:id/evidence-files
router.get("/questionnaires/:id/evidence-files", managerOnly, async (req, res): Promise<void> => {
  const raw = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const params = ListQuestionnaireEvidenceFilesParams.safeParse({ id: raw });
  if (!params.success) { res.status(400).json({ error: "Invalid id" }); return; }

  const qp = ListQuestionnaireEvidenceFilesQueryParams.safeParse(req.query);
  if (!qp.success) { res.status(400).json({ error: qp.error.message }); return; }
  const questionId = qp.data.questionId;

  const conditions = [eq(questionnaireEvidenceFilesTable.questionnaireId, params.data.id)];
  if (questionId) conditions.push(eq(questionnaireEvidenceFilesTable.questionId, questionId));

  const files = await db.select().from(questionnaireEvidenceFilesTable).where(and(...conditions));
  res.json(files.map(formatEvidenceFile));
});

// POST /questionnaires/:id/evidence-files
router.post("/questionnaires/:id/evidence-files", managerOnly, async (req, res): Promise<void> => {
  const raw = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const params = SaveQuestionnaireEvidenceFileParams.safeParse({ id: raw });
  if (!params.success) { res.status(400).json({ error: "Invalid id" }); return; }

  const body = SaveQuestionnaireEvidenceFileBody.safeParse(req.body);
  if (!body.success) { res.status(400).json({ error: body.error.message }); return; }
  if (isPersonnelObjectPath(body.data.objectPath)) {
    res.status(403).json({ error: "Personnel originals cannot be used as questionnaire evidence." }); return;
  }

  const [q] = await db.select().from(questionnairesTable).where(eq(questionnairesTable.id, params.data.id));
  if (!q) { res.status(404).json({ error: "Questionnaire not found" }); return; }

  const [inserted] = await db.insert(questionnaireEvidenceFilesTable).values({
    questionnaireId: params.data.id,
    questionId: body.data.questionId,
    objectPath: body.data.objectPath,
    fileName: body.data.fileName,
    fileType: body.data.fileType,
    fileSize: body.data.fileSize,
    uploadedBy: req.user
      ? [req.user.firstName, req.user.lastName].filter(Boolean).join(" ") || null
      : null,
  }).returning();

  res.json(formatEvidenceFile(inserted));
});

// DELETE /questionnaires/:id/evidence-files/:fileId
router.delete("/questionnaires/:id/evidence-files/:fileId", managerOnly, async (req, res): Promise<void> => {
  const rawId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const rawFileId = Array.isArray(req.params.fileId) ? req.params.fileId[0] : req.params.fileId;
  const params = DeleteQuestionnaireEvidenceFileParams.safeParse({
    id: rawId,
    fileId: rawFileId,
  });
  if (!params.success) { res.status(400).json({ error: "Invalid params" }); return; }

  const [file] = await db.select().from(questionnaireEvidenceFilesTable).where(
    and(
      eq(questionnaireEvidenceFilesTable.id, params.data.fileId),
      eq(questionnaireEvidenceFilesTable.questionnaireId, params.data.id)
    )
  );
  if (!file) { res.status(404).json({ error: "File not found" }); return; }

  await db.delete(questionnaireEvidenceFilesTable).where(eq(questionnaireEvidenceFilesTable.id, params.data.fileId));
  res.status(204).end();
});

// GET /questionnaires/:id/evidence-files/:fileId/download-url
router.get("/questionnaires/:id/evidence-files/:fileId/download-url", managerOnly, async (req, res): Promise<void> => {
  const rawId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const rawFileId = Array.isArray(req.params.fileId) ? req.params.fileId[0] : req.params.fileId;
  const params = GetEvidenceFileDownloadUrlParams.safeParse({
    id: rawId,
    fileId: rawFileId,
  });
  if (!params.success) { res.status(400).json({ error: "Invalid params" }); return; }

  const [file] = await db.select().from(questionnaireEvidenceFilesTable).where(
    and(
      eq(questionnaireEvidenceFilesTable.id, params.data.fileId),
      eq(questionnaireEvidenceFilesTable.questionnaireId, params.data.id)
    )
  );
  if (!file) { res.status(404).json({ error: "File not found" }); return; }

  try {
    if (isPersonnelObjectPath(file.objectPath)) {
      res.status(403).json({ error: "Personnel originals are available only through the private Staff Portal." }); return;
    }
    const downloadUrl = await objectStorageService.getSignedDownloadUrl(file.objectPath);
    res.json({ downloadUrl });
  } catch {
    res.status(500).json({ error: "Failed to generate download URL" });
  }
});

// PUT /questionnaires/:id/answers
router.put("/questionnaires/:id/answers", managerOnly, async (req, res): Promise<void> => {
  const raw = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const params = SaveQuestionnaireAnswersParams.safeParse({ id: raw });
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const body = SaveQuestionnaireAnswersBody.safeParse(req.body);
  if (!body.success) {
    res.status(400).json({ error: body.error.message });
    return;
  }
  const [questionnaire] = await db
    .select()
    .from(questionnairesTable)
    .where(eq(questionnairesTable.id, params.data.id));
  if (!questionnaire) {
    res.status(404).json({ error: "Questionnaire not found" });
    return;
  }

  // Upsert each answer
  for (const answer of body.data.answers) {
    const [existing] = await db
      .select()
      .from(questionnaireAnswersTable)
      .where(
        and(
          eq(questionnaireAnswersTable.questionnaireId, params.data.id),
          eq(questionnaireAnswersTable.questionId, answer.questionId)
        )
      );
    if (existing) {
      await db
        .update(questionnaireAnswersTable)
        .set({
          response: answer.response ?? null,
          evidenceNotes: answer.evidenceNotes ?? null,
          actionsRequired: answer.actionsRequired ?? null,
        })
        .where(eq(questionnaireAnswersTable.id, existing.id));
    } else {
      await db.insert(questionnaireAnswersTable).values({
        questionnaireId: params.data.id,
        questionId: answer.questionId,
        response: answer.response ?? null,
        evidenceNotes: answer.evidenceNotes ?? null,
        actionsRequired: answer.actionsRequired ?? null,
      });
    }
  }

  const [updated] = await db
    .select()
    .from(questionnairesTable)
    .where(eq(questionnairesTable.id, params.data.id));
  res.json(await buildQuestionnaireDetail(updated));
});

export default router;
