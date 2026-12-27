import { Router, type IRouter } from "express";
import { desc, eq, inArray } from "drizzle-orm";
import { reconcileLinkedSource } from "../lib/clientCrossCheck";
import {
  db,
  evidenceTable,
  kloesTable,
  responsiveCareEvidenceLinksTable,
  responsiveCareTable,
} from "@workspace/db";
import {
  CreateResponsiveCareRecordBody,
  DeleteResponsiveCareRecordParams,
  GetResponsiveCareRecordParams,
  GetResponsiveCareRecordResponse,
  ListResponsiveCareRecordsQueryParams,
  ListResponsiveCareRecordsResponse,
  UpdateResponsiveCareRecordBody,
  UpdateResponsiveCareRecordParams,
  UpdateResponsiveCareRecordResponse,
} from "@workspace/api-zod";
import { managerOnly } from "../middlewares/managerOnly";
import { decisionKey, loadReviewDecisionSets } from "../lib/dataReview";

const router: IRouter = Router();

function duplicateArrayError(data: { impactAreas?: string[]; evidenceIds?: number[] }) {
  if (data.impactAreas && new Set(data.impactAreas).size !== data.impactAreas.length) {
    return "Impact areas must not contain duplicates.";
  }
  if (data.evidenceIds && new Set(data.evidenceIds).size !== data.evidenceIds.length) {
    return "Evidence links must not contain duplicates.";
  }
  return null;
}

async function serializeRecord(record: typeof responsiveCareTable.$inferSelect) {
  const [[kloe], evidenceLinks] = await Promise.all([
    record.kloeId
      ? db
          .select({ code: kloesTable.code, title: kloesTable.question })
          .from(kloesTable)
          .where(eq(kloesTable.id, record.kloeId))
      : Promise.resolve([]),
    db
      .select({ evidenceId: responsiveCareEvidenceLinksTable.evidenceId })
      .from(responsiveCareEvidenceLinksTable)
      .where(eq(responsiveCareEvidenceLinksTable.responsiveCareId, record.id)),
  ]);

  return {
    ...record,
    evidenceIds: evidenceLinks.map((link) => link.evidenceId),
    kloeCode: kloe?.code ?? null,
    kloeTitle: kloe?.title ?? null,
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
  };
}

async function validateLinks(kloeId: number | null | undefined, evidenceIds: number[] | undefined) {
  if (kloeId != null) {
    const [kloe] = await db.select({ id: kloesTable.id }).from(kloesTable).where(eq(kloesTable.id, kloeId));
    if (!kloe) return "The selected CQC statement was not found.";
  }

  if (evidenceIds?.length) {
    const uniqueIds = [...new Set(evidenceIds)];
    const found = await db.select({ id: evidenceTable.id }).from(evidenceTable).where(inArray(evidenceTable.id, uniqueIds));
    if (found.length !== uniqueIds.length) return "One or more selected evidence records were not found.";
  }

  return null;
}

router.use("/responsive-care", managerOnly);

router.get("/responsive-care", async (req, res): Promise<void> => {
  const query = ListResponsiveCareRecordsQueryParams.safeParse(req.query);
  if (!query.success) {
    res.status(400).json({ error: query.error.message });
    return;
  }

  const includeArchived = req.query.includeArchived === "true" || req.query.includeFlagged === "true";
  const [rows, decisions] = await Promise.all([
    db
      .select()
      .from(responsiveCareTable)
      .orderBy(desc(responsiveCareTable.identifiedDate), desc(responsiveCareTable.createdAt)),
    loadReviewDecisionSets(),
  ]);

  const filtered = rows.filter((row) => (
    (includeArchived || (!decisions.archived.responsive_care.has(row.id) && !decisions.misfiledHr.responsive_care.has(row.id))) &&
    (!query.data.status || row.status === query.data.status) &&
    (!query.data.raisedBy || row.raisedBy === query.data.raisedBy) &&
    (!query.data.triggerType || row.triggerType === query.data.triggerType)
  ));

  const parsed = ListResponsiveCareRecordsResponse.parse(await Promise.all(filtered.map(serializeRecord)));
  res.json(parsed.map((item) => {
    const rev = decisions.byKey.get(decisionKey("responsive_care", item.id));
    return {
      ...item,
      archived: decisions.archived.responsive_care.has(item.id),
      misfiledHr: decisions.misfiledHr.responsive_care.has(item.id),
      misfiledNote: rev?.decision === "misfiled_hr" ? rev.note : null,
      misfiledByName: rev?.decision === "misfiled_hr" ? rev.decidedByName : null,
      misfiledAt: rev?.decision === "misfiled_hr" ? rev.decidedAt.toISOString() : null,
    };
  }));
});

router.post("/responsive-care", async (req, res): Promise<void> => {
  const body = CreateResponsiveCareRecordBody.safeParse(req.body);
  if (!body.success) {
    res.status(400).json({ error: body.error.message });
    return;
  }
  const duplicateError = duplicateArrayError(body.data);
  if (duplicateError) {
    res.status(400).json({ error: duplicateError });
    return;
  }

  const linkError = await validateLinks(body.data.kloeId, body.data.evidenceIds);
  if (linkError) {
    res.status(400).json({ error: linkError });
    return;
  }

  const { evidenceIds, identifiedDate, implementedDate, ...input } = body.data;
  const row = await db.transaction(async (tx) => {
    const [created] = await tx.insert(responsiveCareTable).values({
      ...input,
      clientName: input.clientName.trim(),
      requestIdentified: input.requestIdentified.trim(),
      actionTaken: input.actionTaken.trim(),
      differenceMade: input.differenceMade.trim(),
      identifiedDate: identifiedDate ?? null,
      implementedDate: implementedDate ?? null,
    }).returning();

    if (evidenceIds.length) {
      await tx.insert(responsiveCareEvidenceLinksTable).values(
        evidenceIds.map((evidenceId) => ({ responsiveCareId: created.id, evidenceId })),
      );
    }
    return created;
  });

  res.status(201).json(GetResponsiveCareRecordResponse.parse(await serializeRecord(row)));
});

router.get("/responsive-care/:id", async (req, res): Promise<void> => {
  const params = GetResponsiveCareRecordParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }

  const [row] = await db.select().from(responsiveCareTable).where(eq(responsiveCareTable.id, params.data.id));
  if (!row) {
    res.status(404).json({ error: "Responsive care record not found." });
    return;
  }
  res.json(GetResponsiveCareRecordResponse.parse(await serializeRecord(row)));
});

router.patch("/responsive-care/:id", async (req, res): Promise<void> => {
  const params = UpdateResponsiveCareRecordParams.safeParse(req.params);
  const body = UpdateResponsiveCareRecordBody.safeParse(req.body);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  if (!body.success) {
    res.status(400).json({ error: body.error.message });
    return;
  }
  if (Object.keys(body.data).length === 0) {
    res.status(400).json({ error: "At least one field must be provided." });
    return;
  }
  const duplicateError = duplicateArrayError(body.data);
  if (duplicateError) {
    res.status(400).json({ error: duplicateError });
    return;
  }

  const linkError = await validateLinks(body.data.kloeId, body.data.evidenceIds);
  if (linkError) {
    res.status(400).json({ error: linkError });
    return;
  }

  const { evidenceIds, identifiedDate, implementedDate, ...input } = body.data;
  const row = await db.transaction(async (tx) => {
    const [updated] = await tx.update(responsiveCareTable).set({
      ...input,
      ...(input.clientName === undefined ? {} : { clientName: input.clientName.trim() }),
      ...(input.requestIdentified === undefined ? {} : { requestIdentified: input.requestIdentified.trim() }),
      ...(input.actionTaken === undefined ? {} : { actionTaken: input.actionTaken.trim() }),
      ...(input.differenceMade === undefined ? {} : { differenceMade: input.differenceMade.trim() }),
      ...(identifiedDate === undefined ? {} : { identifiedDate }),
      ...(implementedDate === undefined ? {} : { implementedDate }),
    }).where(eq(responsiveCareTable.id, params.data.id)).returning();

    if (!updated || evidenceIds === undefined) return updated;
    await tx.delete(responsiveCareEvidenceLinksTable).where(eq(responsiveCareEvidenceLinksTable.responsiveCareId, updated.id));
    if (evidenceIds.length) {
      await tx.insert(responsiveCareEvidenceLinksTable).values(
        evidenceIds.map((evidenceId) => ({ responsiveCareId: updated.id, evidenceId })),
      );
    }
    return updated;
  });

  if (!row) {
    res.status(404).json({ error: "Responsive care record not found." });
    return;
  }
  await reconcileLinkedSource("responsiveCare", row.id).catch((err) =>
    req.log.error({ err }, "Updated responsive-care record; AI review awaits manager request"));
  res.json(UpdateResponsiveCareRecordResponse.parse(await serializeRecord(row)));
});

router.delete("/responsive-care/:id", async (req, res): Promise<void> => {
  const params = DeleteResponsiveCareRecordParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const [deleted] = await db.delete(responsiveCareTable).where(eq(responsiveCareTable.id, params.data.id)).returning({ id: responsiveCareTable.id });
  if (!deleted) {
    res.status(404).json({ error: "Responsive care record not found." });
    return;
  }
  await reconcileLinkedSource("responsiveCare", deleted.id).catch((err) =>
    req.log.error({ err }, "Deleted responsive-care record; AI review awaits manager request"));
  res.sendStatus(204);
});

export default router;