import { Router, type IRouter } from "express";
import { and, eq } from "drizzle-orm";
import { z } from "zod/v4";
import {
  actionsTable,
  auditsTable,
  evidenceTable,
  managerDataReviewsTable,
  responsiveCareTable,
  DATA_REVIEW_RECORD_TYPES,
  type DataReviewRecordType,
} from "@workspace/db";
import { managerOnly, managerTransaction } from "../middlewares/managerOnly";
import { buildDataReviewSummary } from "../lib/dataReview";

const router: IRouter = Router();
router.use("/data-review", managerOnly);

const recordTypeSchema = z.enum(DATA_REVIEW_RECORD_TYPES);
const decisionBodySchema = z.object({
  decision: z.enum(["confirmed_real", "archived", "misfiled_hr", "restore"]),
  note: z.string().trim().max(500).nullable().optional(),
});

function parsePositiveId(raw: string | string[] | undefined): number | null {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (!value || !/^[1-9]\d*$/.test(value)) return null;
  const num = Number(value);
  return Number.isSafeInteger(num) ? num : null;
}

async function targetExists(
  tx: Parameters<Parameters<typeof managerTransaction>[2]>[0],
  recordType: DataReviewRecordType,
  recordId: number,
): Promise<boolean> {
  if (recordType === "action") {
    const [row] = await tx.select({ id: actionsTable.id }).from(actionsTable).where(eq(actionsTable.id, recordId));
    return Boolean(row);
  }
  if (recordType === "evidence") {
    const [row] = await tx.select({ id: evidenceTable.id }).from(evidenceTable).where(eq(evidenceTable.id, recordId));
    return Boolean(row);
  }
  if (recordType === "audit") {
    const [row] = await tx.select({ id: auditsTable.id }).from(auditsTable).where(eq(auditsTable.id, recordId));
    return Boolean(row);
  }
  const [row] = await tx.select({ id: responsiveCareTable.id }).from(responsiveCareTable).where(eq(responsiveCareTable.id, recordId));
  return Boolean(row);
}

router.get("/data-review", async (_req, res): Promise<void> => {
  const summary = await buildDataReviewSummary();
  res.json(summary);
});

router.post("/data-review/:type/:id/decision", async (req, res): Promise<void> => {
  const typeParsed = recordTypeSchema.safeParse(req.params.type);
  const recordId = parsePositiveId(req.params.id);
  if (!typeParsed.success || recordId === null) {
    res.status(400).json({ error: "Invalid record type or id." });
    return;
  }

  const bodyParsed = decisionBodySchema.safeParse(req.body);
  if (!bodyParsed.success) {
    res.status(400).json({ error: bodyParsed.error.message });
    return;
  }

  const recordType = typeParsed.data;
  const { decision, note } = bodyParsed.data;
  if (decision === "misfiled_hr" && recordType !== "responsive_care") {
    res.status(400).json({ error: "Misfiled staff supervision/HR flag applies only to Responsive Care records." });
    return;
  }

  const result = await managerTransaction(req, res, async (tx) => {
    const exists = await targetExists(tx, recordType, recordId);
    if (!exists) return { status: 404 as const };

    if (decision === "restore") {
      await tx
        .delete(managerDataReviewsTable)
        .where(
          and(
            eq(managerDataReviewsTable.recordType, recordType),
            eq(managerDataReviewsTable.recordId, recordId),
          ),
        );
      return { status: 200 as const, decision: null };
    }

    const actor = req.user!;
    const decidedByName =
      [actor.firstName, actor.lastName].filter(Boolean).join(" ").trim() ||
      actor.email ||
      "Manager";
    const cleanNote = note && note.length > 0 ? note : null;
    const now = new Date();

    const [saved] = await tx
      .insert(managerDataReviewsTable)
      .values({
        recordType,
        recordId,
        decision,
        note: cleanNote,
        decidedById: actor.id,
        decidedByName,
        decidedAt: now,
      })
      .onConflictDoUpdate({
        target: [managerDataReviewsTable.recordType, managerDataReviewsTable.recordId],
        set: {
          decision,
          note: cleanNote,
          decidedById: actor.id,
          decidedByName,
          decidedAt: now,
        },
      })
      .returning();

    return { status: 200 as const, decision: saved };
  });

  if (!result) return;
  if (result.value.status === 404) {
    res.status(404).json({ error: "Record not found." });
    return;
  }

  const summary = await buildDataReviewSummary();
  const item = summary.items.find((i) => i.recordType === recordType && i.recordId === recordId) ?? null;
  res.json({ item, counts: summary.counts });
});

export default router;
