import { and, eq, isNull, sql } from "drizzle-orm";
import { appDataSeedsTable, clientsTable, db } from "@workspace/db";
import { EXCLUDED_CARE_CLIENT_ID, queueStuckScans } from "./carePlanScanning";
import { logger } from "./logger";

export const KLO37_RECOVERY_SEED_KEY = "klo37-care-plan-scan-recovery-2026-12-21";
export const KLO37_CARE_DETAIL_BACKFILL_SEED_KEY = "klo37-care-detail-backfill-2026-12-21";
const PATRICIA_BARTON_CLIENT_ID = 18;
const PATRICIA_BARTON_REVIEW_DATE = "2027-02-26";

export type CareDetailFieldKey =
  | "careNeeds"
  | "preferences"
  | "communicationConsent"
  | "mobility"
  | "personalCare"
  | "nutrition"
  | "medicationSupport"
  | "risksInstructions";

export interface CareDetailBackfillItem {
  clientId: number;
  client: string;
  field: CareDetailFieldKey;
  text: string;
}

const FIELD_COLUMN_MAP = {
  careNeeds: clientsTable.careNeeds,
  preferences: clientsTable.preferences,
  communicationConsent: clientsTable.communicationConsent,
  mobility: clientsTable.mobility,
  personalCare: clientsTable.personalCare,
  nutrition: clientsTable.nutrition,
  medicationSupport: clientsTable.medicationSupport,
  risksInstructions: clientsTable.risksInstructions,
} as const;

export const KLO37_CARE_DETAIL_BACKFILL_ITEMS: readonly CareDetailBackfillItem[] = [
  {
    clientId: 19,
    client: "Pattie Bennett",
    field: "medicationSupport",
    text: "Current AxisCare MAR (November 2026) lists: Memantine 20mg, oral, every day at dinner; Clopidogrel 75mg tab, oral, every day in the morning; Ramipril 10mg cap, oral, every day in the morning; Atorvastatin 80mg tab, oral, every day in the morning; Doxazosin 4mg tab, oral, every day in the morning and at dinner. Always follow the current MAR in AxisCare. Level of medication support: [RM to confirm]. Allergies: [RM to confirm].",
  },
  {
    clientId: 19,
    client: "Pattie Bennett",
    field: "risksInstructions",
    text: "Pattie lives with dementia / Alzheimer's (AxisCare). AxisCare records DNR = Yes; location of the DNACPR form: [RM to confirm]. Carer preference: female carers only (AxisCare 'FEMALE ONLY'); preferred carer Annie Hopton. Lives with her husband Ken, who is recorded as an informal carer. GP: Garstang Medical Practice (01995 607 399). Preferred hospital: Lancaster. Allergies: [RM to confirm]. Capacity: [RM to confirm]. Detailed risk assessments are held in Zoho: [RM to confirm] content before relying on this summary.",
  },
  {
    clientId: 19,
    client: "Pattie Bennett",
    field: "personalCare",
    text: "AxisCare care summary records support with personal care. Detailed personal care instructions: [RM to confirm] from Pattie's holistic care plan.",
  },
  {
    clientId: 31,
    client: "Christine Margaret Hornby",
    field: "nutrition",
    text: "Help with vegetable/meal preparation as Christine chooses. If she is eating, give her time.",
  },
  {
    clientId: 31,
    client: "Christine Margaret Hornby",
    field: "risksInstructions",
    text: "Ask about leg swelling/dressing and report changes. Call 999 for sudden speech difficulty, facial droop or arm weakness. For painful, hot, swollen leg skin or new one-sided swelling seek urgent GP/NHS 111 advice. Report unexplained bruising. Female carers only.",
  },
  {
    clientId: 10,
    client: "Julie-Ann Mausolf",
    field: "mobility",
    text: "Julie-Ann uses a walking stick (Zoho Holistic Care Plan v1.9). Further mobility instructions: [RM to confirm].",
  },
  {
    clientId: 10,
    client: "Julie-Ann Mausolf",
    field: "medicationSupport",
    text: "Julie-Ann self-manages her medication (Zoho Holistic Care Plan v1.9).",
  },
  {
    clientId: 10,
    client: "Julie-Ann Mausolf",
    field: "risksInstructions",
    text: "Julie-Ann has Crohn's with ileostomy, osteoarthritis, fibromyalgia and mental health needs (bipolar, OCD, PTSD). Follow stoma team fluid/diet guidance. Report dehydration urgently (GP/NHS 111). Oven safety to be confirmed after an oven fire. Report wellbeing changes.",
  },
  {
    clientId: 32,
    client: "Kath and Bob Jackson",
    field: "mobility",
    text: "Ask Kath about pain, dizziness, breathlessness and walker use; ask Bob about dizziness, knees and confidence. Allow time to stand and settle; use rails; keep the kitchen step and routes clear. Do not manually lift or attempt unassessed transfers.",
  },
  {
    clientId: 32,
    client: "Kath and Bob Jackson",
    field: "medicationSupport",
    text: "Kath and Bob both self-manage their medicines. Contact the office about any unexpected prompt.",
  },
  {
    clientId: 32,
    client: "Kath and Bob Jackson",
    field: "nutrition",
    text: "Offer a cup of tea and a chat; support shopping. Individual food and drink needs: refer to each person's own plan.",
  },
  {
    clientId: 12,
    client: "Kathleen Pogson",
    field: "careNeeds",
    text: "Personal care, pressure area care, nutrition support and companionship, as per care plan.",
  },
  {
    clientId: 12,
    client: "Kathleen Pogson",
    field: "communicationConsent",
    text: "Introduce yourself, offer one or two choices and give Kath time. Ask permission; if declined, offer an alternative or come back later. Kath prefers a female carer for personal care. Record decisions and changes.",
  },
  {
    clientId: 12,
    client: "Kathleen Pogson",
    field: "mobility",
    text: "Kath has a history of falls and is frail. Report falls, pain or skin changes to the office. Detailed mobility instructions: [RM to confirm].",
  },
  {
    clientId: 30,
    client: "Lesley Davies",
    field: "careNeeds",
    text: "Personal care, skin care, domestic support and companionship, including agreed household and cat-care tasks, as per care plan.",
  },
  {
    clientId: 30,
    client: "Lesley Davies",
    field: "medicationSupport",
    text: "Apply topical products only per the current topical MAR/body map (Derma-S, Zerolon, E45; Trimovate only as prescribed) and record product and site.",
  },
  {
    clientId: 30,
    client: "Lesley Davies",
    field: "nutrition",
    text: "Offer a drink if Lesley wants one. Other nutrition instructions: [RM to confirm].",
  },
  {
    clientId: 16,
    client: "Margaret Dunn",
    field: "medicationSupport",
    text: "Take handover from Philip and get the locked medicines box key. Give medicines per MAR (levothyroxine around 08:15, other morning medicines around 08:45, excluding Creon).",
  },
  {
    clientId: 16,
    client: "Margaret Dunn",
    field: "nutrition",
    text: "Offer tea, toast with marmalade and supplement drinks when Margaret is alert and safe to swallow.",
  },
  {
    clientId: 16,
    client: "Margaret Dunn",
    field: "mobility",
    text: "Support Margaret's first walk to the toilet after sleep; avoid the steep rear step.",
  },
  {
    clientId: 16,
    client: "Margaret Dunn",
    field: "personalCare",
    text: "Personal care and continence/UTI monitoring as per care plan. Detailed personal care instructions: [RM to confirm].",
  },
  {
    clientId: 20,
    client: "Paul O'Sullivan",
    field: "careNeeds",
    text: "Meal preparation with swallowing support, mobility/transfer safety, companionship and household tasks, as per care plan.",
  },
  {
    clientId: 20,
    client: "Paul O'Sullivan",
    field: "preferences",
    text: "Paul is a retired Sales Director who speaks seven languages. He enjoys reading, his computer, paperwork, and his home and garden, and values punctuality and order. Return items to Paul's agreed places. Tell Paul by text if you are late.",
  },
  {
    clientId: 18,
    client: "Patricia Barton",
    field: "mobility",
    text: "Do not assume Pat can transfer or reposition independently. Follow the current moving and handling plan and staffing requirements. Never undertake a two-person task alone.",
  },
  {
    clientId: 18,
    client: "Patricia Barton",
    field: "personalCare",
    text: "As agreed: personal care in bed, mouth care, skin inspection, repositioning, catheter/stoma care and output records. District Nurses manage clinical procedures.",
  },
  {
    clientId: 18,
    client: "Patricia Barton",
    field: "nutrition",
    text: "Soft, low-residue, low-fat diet; avoid onions as recorded. Offer small portions and preferred warm drinks as tolerated. Record intake.",
  },
  {
    clientId: 18,
    client: "Patricia Barton",
    field: "medicationSupport",
    text: "Medication per MAR; medicines only as authorised; verify the current regimen.",
  },
  {
    clientId: 18,
    client: "Patricia Barton",
    field: "risksInstructions",
    text: "Risks: recurrent bowel obstruction, dehydration, pressure damage (right hip), frailty, unsafe transfers, infection, sedation and anxiety. Check the pressure-relieving mattress and positioning plan. Never force intake, mobilise unsafely, manipulate clinical devices outside competence, or handle Pat's cash/card. Report repeated vomiting, severe pain, reduced or absent stoma or catheter output, new confusion, fever or excessive drowsiness promptly. Call 999 for life-threatening emergencies. Follow the current ACP/DNACPR (recorded; yellow folder by front door per prior information - verify).",
  },
  {
    clientId: 13,
    client: "Kathleen Winder",
    field: "mobility",
    text: "Encourage safe mobility and allow Kathleen to put away laundry or complete tasks she chooses.",
  },
  {
    clientId: 13,
    client: "Kathleen Winder",
    field: "risksInstructions",
    text: "Kathleen enjoys a warmed wheat bag; heat it safely according to instructions and check the temperature. Leave fresh water within reach. She may decline drinks, food, pudding or household tasks; respect her decision and record it.",
  },
];

export async function runKlo37DataBackfill(): Promise<void> {
  // Verified source: Pat_Barton_05_Personalised_care_plan_and_review.txt
  // ("Lead to confirm; review 26/02/2027"). Guarded: only sets review_date when NULL.
  const updated = await db.update(clientsTable)
    .set({ reviewDate: PATRICIA_BARTON_REVIEW_DATE, updatedAt: new Date() })
    .where(and(
      eq(clientsTable.id, PATRICIA_BARTON_CLIENT_ID),
      isNull(clientsTable.reviewDate),
    ))
    .returning({ id: clientsTable.id, reviewDate: clientsTable.reviewDate });

  if (updated.length > 0) {
    logger.info({ clientId: PATRICIA_BARTON_CLIENT_ID, reviewDate: PATRICIA_BARTON_REVIEW_DATE },
      "KLO-37: backfilled Patricia Barton review_date where NULL");
  }
}

export async function runKlo37CareDetailBackfill(): Promise<{
  applied: number;
  skippedExisting: number;
  skippedMismatch: number;
}> {
  const [alreadyApplied] = await db.select({ key: appDataSeedsTable.key })
    .from(appDataSeedsTable)
    .where(eq(appDataSeedsTable.key, KLO37_CARE_DETAIL_BACKFILL_SEED_KEY));
  if (alreadyApplied) {
    return { applied: 0, skippedExisting: 0, skippedMismatch: 0 };
  }

  let applied = 0;
  let skippedExisting = 0;
  let skippedMismatch = 0;

  for (const item of KLO37_CARE_DETAIL_BACKFILL_ITEMS) {
    if (item.clientId === EXCLUDED_CARE_CLIENT_ID) {
      skippedMismatch++;
      continue;
    }
    const column = FIELD_COLUMN_MAP[item.field];
    const [existing] = await db.select({
      id: clientsTable.id,
      name: clientsTable.name,
      currentValue: column,
    }).from(clientsTable).where(eq(clientsTable.id, item.clientId));

    if (!existing || existing.name !== item.client) {
      skippedMismatch++;
      logger.warn({
        clientId: item.clientId,
        expectedName: item.client,
        actualName: existing?.name ?? null,
        field: item.field,
      }, "KLO-37 care-detail backfill skipped: client ID/name mismatch");
      continue;
    }

    if (existing.currentValue && existing.currentValue.trim().length > 0) {
      skippedExisting++;
      logger.info({
        clientId: item.clientId,
        client: item.client,
        field: item.field,
      }, "KLO-37 care-detail backfill skipped: field already populated");
      continue;
    }

    const updated = await db.update(clientsTable)
      .set({ [item.field]: item.text, updatedAt: new Date() })
      .where(and(
        eq(clientsTable.id, item.clientId),
        eq(clientsTable.name, item.client),
        sql`(${column} IS NULL OR btrim(${column}) = '')`,
      ))
      .returning({ id: clientsTable.id });

    if (updated.length > 0) {
      applied++;
      logger.info({ clientId: item.clientId, client: item.client, field: item.field },
        "KLO-37 care-detail backfill applied");
    } else {
      skippedExisting++;
    }
  }

  await db.insert(appDataSeedsTable)
    .values({ key: KLO37_CARE_DETAIL_BACKFILL_SEED_KEY })
    .onConflictDoNothing();

  logger.info({
    seedKey: KLO37_CARE_DETAIL_BACKFILL_SEED_KEY,
    applied,
    skippedExisting,
    skippedMismatch,
  }, "KLO-37: care-detail backfill completed and recorded");

  return { applied, skippedExisting, skippedMismatch };
}

export async function runKlo37CarePlanScanRecovery(): Promise<void> {
  await runKlo37DataBackfill();
  await runKlo37CareDetailBackfill();

  const [applied] = await db.select({ key: appDataSeedsTable.key })
    .from(appDataSeedsTable)
    .where(eq(appDataSeedsTable.key, KLO37_RECOVERY_SEED_KEY));
  if (applied) return;

  logger.info({ seedKey: KLO37_RECOVERY_SEED_KEY }, "KLO-37: starting sequential background scan recovery");
  const { queuedPlans, queuedSourceDocuments } = await queueStuckScans({ awaitCompletion: true });

  await db.insert(appDataSeedsTable)
    .values({ key: KLO37_RECOVERY_SEED_KEY })
    .onConflictDoNothing();

  logger.info({
    seedKey: KLO37_RECOVERY_SEED_KEY,
    plansProcessed: queuedPlans.length,
    sourceDocsProcessed: queuedSourceDocuments.length,
  }, "KLO-37: sequential background scan recovery completed and recorded");
}

export function startKlo37CarePlanRecoveryBackground(): void {
  void runKlo37CarePlanScanRecovery().catch((err) => {
    logger.error({ err, seedKey: KLO37_RECOVERY_SEED_KEY }, "KLO-37: background scan recovery failed");
  });
}
