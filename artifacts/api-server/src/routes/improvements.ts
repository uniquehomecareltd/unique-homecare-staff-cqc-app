import { Router, type IRouter } from "express";
import { desc, eq, inArray } from "drizzle-orm";
import {
  db,
  evidenceTable,
  improvementEvidenceLinksTable,
  improvementsTable,
  kloesTable,
} from "@workspace/db";
import {
  CreateImprovementBody,
  DeleteImprovementParams,
  GetImprovementParams,
  GetImprovementResponse,
  ListImprovementsQueryParams,
  ListImprovementsResponse,
  UpdateImprovementBody,
  UpdateImprovementParams,
  UpdateImprovementResponse,
} from "@workspace/api-zod";
import { managerOnly } from "../middlewares/managerOnly";

const router: IRouter = Router();

function toDateString(value: Date) {
  return value.toISOString().slice(0, 10);
}

function isValidDateInput(value: unknown) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && toDateString(parsed) === value;
}

function hasInvalidDates(body: unknown) {
  if (!body || typeof body !== "object") return false;
  return (
    ("identifiedDate" in body && !isValidDateInput(body.identifiedDate)) ||
    ("targetReviewDate" in body &&
      body.targetReviewDate !== null &&
      !isValidDateInput(body.targetReviewDate))
  );
}

function hasDuplicateEvidenceIds(evidenceIds: unknown) {
  return (
    Array.isArray(evidenceIds) &&
    new Set(evidenceIds).size !== evidenceIds.length
  );
}

function isValidId(id: number) {
  return Number.isInteger(id) && id > 0;
}

async function serializeImprovement(improvement: typeof improvementsTable.$inferSelect) {
  const [[kloe], evidenceLinks] = await Promise.all([
    improvement.kloeId
      ? db
          .select({ code: kloesTable.code, title: kloesTable.question })
          .from(kloesTable)
          .where(eq(kloesTable.id, improvement.kloeId))
      : Promise.resolve([]),
    db
      .select({ evidenceId: improvementEvidenceLinksTable.evidenceId })
      .from(improvementEvidenceLinksTable)
      .where(eq(improvementEvidenceLinksTable.improvementId, improvement.id)),
  ]);

  return {
    ...improvement,
    evidenceIds: evidenceLinks.map((link) => link.evidenceId),
    kloeCode: kloe?.code ?? null,
    kloeTitle: kloe?.title ?? null,
    createdAt: improvement.createdAt.toISOString(),
    updatedAt: improvement.updatedAt.toISOString(),
  };
}

async function linkedRecordsExist(kloeId: number | null | undefined, evidenceIds: number[] | undefined) {
  if (kloeId != null) {
    const [kloe] = await db
      .select({ id: kloesTable.id })
      .from(kloesTable)
      .where(eq(kloesTable.id, kloeId));
    if (!kloe) return { valid: false, error: "The selected CQC statement was not found." };
  }

  if (evidenceIds && evidenceIds.length > 0) {
    const uniqueIds = [...new Set(evidenceIds)];
    const found = await db
      .select({ id: evidenceTable.id })
      .from(evidenceTable)
      .where(inArray(evidenceTable.id, uniqueIds));
    if (found.length !== uniqueIds.length) {
      return { valid: false, error: "One or more selected evidence records were not found." };
    }
  }

  return { valid: true };
}

router.use("/improvements", managerOnly);

router.get("/improvements", async (req, res): Promise<void> => {
  const query = ListImprovementsQueryParams.safeParse(req.query);
  if (!query.success) {
    res.status(400).json({ error: query.error.message });
    return;
  }

  const rows = await db
    .select()
    .from(improvementsTable)
    .orderBy(desc(improvementsTable.identifiedDate), desc(improvementsTable.createdAt));

  const filtered = rows.filter((row) => (
    (!query.data.status || row.status === query.data.status) &&
    (!query.data.source || row.source === query.data.source)
  ));

  res.json(ListImprovementsResponse.parse(await Promise.all(filtered.map(serializeImprovement))));
});

router.post("/improvements", async (req, res): Promise<void> => {
  if (
    hasInvalidDates(req.body) ||
    hasDuplicateEvidenceIds(req.body?.evidenceIds)
  ) {
    res.status(400).json({ error: "Invalid improvement data." });
    return;
  }
  const body = CreateImprovementBody.safeParse(req.body);
  if (!body.success) {
    res.status(400).json({ error: body.error.message });
    return;
  }

  const links = await linkedRecordsExist(body.data.kloeId, body.data.evidenceIds);
  if (!links.valid) {
    res.status(400).json({ error: links.error });
    return;
  }

  const { evidenceIds, ...input } = body.data;
  const uniqueEvidenceIds = [...new Set(evidenceIds)];
  const row = await db.transaction(async (tx) => {
    const [created] = await tx
      .insert(improvementsTable)
      .values({
        ...input,
        identifiedDate: input.identifiedDate,
        targetReviewDate: input.targetReviewDate ?? null,
        title: input.title.trim(),
        impact: input.impact.trim(),
      })
      .returning();

    if (uniqueEvidenceIds.length > 0) {
      await tx.insert(improvementEvidenceLinksTable).values(
        uniqueEvidenceIds.map((evidenceId) => ({
          improvementId: created.id,
          evidenceId,
        })),
      );
    }

    return created;
  });
  res.status(201).json(GetImprovementResponse.parse(await serializeImprovement(row)));
});

router.get("/improvements/:id", async (req, res): Promise<void> => {
  const params = GetImprovementParams.safeParse(req.params);
  if (!params.success || !isValidId(params.data.id)) {
    res.status(400).json({
      error: params.success ? "Invalid improvement ID." : params.error.message,
    });
    return;
  }

  const [row] = await db
    .select()
    .from(improvementsTable)
    .where(eq(improvementsTable.id, params.data.id));
  if (!row) {
    res.status(404).json({ error: "Improvement record not found." });
    return;
  }

  res.json(GetImprovementResponse.parse(await serializeImprovement(row)));
});

router.patch("/improvements/:id", async (req, res): Promise<void> => {
  const params = UpdateImprovementParams.safeParse(req.params);
  if (!params.success || !isValidId(params.data.id)) {
    res.status(400).json({
      error: params.success ? "Invalid improvement ID." : params.error.message,
    });
    return;
  }

  if (
    hasInvalidDates(req.body) ||
    hasDuplicateEvidenceIds(req.body?.evidenceIds)
  ) {
    res.status(400).json({ error: "Invalid improvement data." });
    return;
  }
  const body = UpdateImprovementBody.safeParse(req.body);
  if (!body.success) {
    res.status(400).json({ error: body.error.message });
    return;
  }

  const links = await linkedRecordsExist(body.data.kloeId, body.data.evidenceIds);
  if (!links.valid) {
    res.status(400).json({ error: links.error });
    return;
  }

  const { evidenceIds, identifiedDate, targetReviewDate, ...input } = body.data;
  const updateData = {
    ...input,
    ...(identifiedDate === undefined
      ? {}
      : { identifiedDate }),
    ...(targetReviewDate === undefined
      ? {}
      : { targetReviewDate }),
    ...(input.title === undefined ? {} : { title: input.title.trim() }),
    ...(input.impact === undefined ? {} : { impact: input.impact.trim() }),
  };
  const row = await db.transaction(async (tx) => {
    const [updated] =
      Object.keys(updateData).length > 0
        ? await tx
            .update(improvementsTable)
            .set(updateData)
            .where(eq(improvementsTable.id, params.data.id))
            .returning()
        : await tx
            .select()
            .from(improvementsTable)
            .where(eq(improvementsTable.id, params.data.id));

    if (!updated || evidenceIds === undefined) return updated;

    await tx
      .delete(improvementEvidenceLinksTable)
      .where(eq(improvementEvidenceLinksTable.improvementId, updated.id));

    const uniqueEvidenceIds = [...new Set(evidenceIds)];
    if (uniqueEvidenceIds.length > 0) {
      await tx.insert(improvementEvidenceLinksTable).values(
        uniqueEvidenceIds.map((evidenceId) => ({
          improvementId: updated.id,
          evidenceId,
        })),
      );
    }

    return updated;
  });
  if (!row) {
    res.status(404).json({ error: "Improvement record not found." });
    return;
  }

  res.json(UpdateImprovementResponse.parse(await serializeImprovement(row)));
});

router.delete("/improvements/:id", async (req, res): Promise<void> => {
  const params = DeleteImprovementParams.safeParse(req.params);
  if (!params.success || !isValidId(params.data.id)) {
    res.status(400).json({
      error: params.success ? "Invalid improvement ID." : params.error.message,
    });
    return;
  }

  const [row] = await db
    .delete(improvementsTable)
    .where(eq(improvementsTable.id, params.data.id))
    .returning({ id: improvementsTable.id });
  if (!row) {
    res.status(404).json({ error: "Improvement record not found." });
    return;
  }

  res.sendStatus(204);
});

export default router;