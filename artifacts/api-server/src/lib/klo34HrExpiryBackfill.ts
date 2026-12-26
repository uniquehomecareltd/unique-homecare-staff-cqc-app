import { and, eq, isNull } from "drizzle-orm";
import { db, personnelItemsTable, personnelTable, usersTable } from "@workspace/db";
import { logger } from "./logger";

export interface HrExpiryBackfillRow {
  staffCode: string;
  name: string;
  category: "identity" | "vehicle_details" | "vehicle_insurance" | "vehicle_mot";
  expiryDate: string;
}

// 30 verified HR expiry dates (passport -> identity, driving licence -> vehicle_details,
// car insurance -> vehicle_insurance, MOT -> vehicle_mot). Guarded by expiry_date IS NULL
// and archived = false; updates ONLY expiry_date.
export const KLO34_HR_EXPIRY_BACKFILL_ROWS: readonly HrExpiryBackfillRow[] = [
  { staffCode: "UH-009", name: "Ann Goode", category: "identity", expiryDate: "2035-05-30" },
  { staffCode: "UH-023", name: "Annie Hopton", category: "identity", expiryDate: "2028-02-09" },
  { staffCode: "UH-022", name: "Andrew Parnell", category: "identity", expiryDate: "2036-07-09" },
  { staffCode: "UH-001", name: "Beth Hartley", category: "identity", expiryDate: "2029-08-12" },
  { staffCode: "UH-018", name: "Chloe Carroll", category: "identity", expiryDate: "2029-08-15" },
  { staffCode: "UH-006", name: "Gemma Coates", category: "identity", expiryDate: "2027-01-21" },
  { staffCode: "UH-007", name: "Jill Dixon", category: "identity", expiryDate: "2029-09-06" },
  { staffCode: "UH-016", name: "Lawal Odunayo", category: "identity", expiryDate: "2027-10-20" },
  { staffCode: "UH-011", name: "Matthew Lee", category: "identity", expiryDate: "2034-02-09" },

  { staffCode: "UH-009", name: "Ann Goode", category: "vehicle_details", expiryDate: "2029-06-17" },
  { staffCode: "UH-023", name: "Annie Hopton", category: "vehicle_details", expiryDate: "2033-01-27" },
  { staffCode: "UH-001", name: "Beth Hartley", category: "vehicle_details", expiryDate: "2036-04-13" },
  { staffCode: "UH-021", name: "Cheryl Sodeau", category: "vehicle_details", expiryDate: "2027-06-01" },
  { staffCode: "UH-018", name: "Chloe Carroll", category: "vehicle_details", expiryDate: "2028-08-20" },
  { staffCode: "UH-006", name: "Gemma Coates", category: "vehicle_details", expiryDate: "2032-10-28" },
  { staffCode: "UH-007", name: "Jill Dixon", category: "vehicle_details", expiryDate: "2029-08-20" },
  { staffCode: "UH-016", name: "Lawal Odunayo", category: "vehicle_details", expiryDate: "2035-05-15" },
  { staffCode: "UH-011", name: "Matthew Lee", category: "vehicle_details", expiryDate: "2033-01-10" },
  { staffCode: "UH-014", name: "Sharon McDonald", category: "vehicle_details", expiryDate: "2032-01-21" },

  { staffCode: "UH-009", name: "Ann Goode", category: "vehicle_insurance", expiryDate: "2027-05-02" },
  { staffCode: "UH-005", name: "Anna Burkill", category: "vehicle_insurance", expiryDate: "2026-07-16" },
  { staffCode: "UH-023", name: "Annie Hopton", category: "vehicle_insurance", expiryDate: "2027-08-20" },
  { staffCode: "UH-022", name: "Andrew Parnell", category: "vehicle_insurance", expiryDate: "2027-02-13" },
  { staffCode: "UH-011", name: "Matthew Lee", category: "vehicle_insurance", expiryDate: "2026-11-20" },
  { staffCode: "UH-012", name: "Metin Selvi", category: "vehicle_insurance", expiryDate: "2027-02-09" },
  { staffCode: "UH-014", name: "Sharon McDonald", category: "vehicle_insurance", expiryDate: "2026-09-20" },

  { staffCode: "UH-005", name: "Anna Burkill", category: "vehicle_mot", expiryDate: "2027-02-20" },
  { staffCode: "UH-007", name: "Jill Dixon", category: "vehicle_mot", expiryDate: "2027-12-22" },
  { staffCode: "UH-011", name: "Matthew Lee", category: "vehicle_mot", expiryDate: "2027-01-27" },
  { staffCode: "UH-012", name: "Metin Selvi", category: "vehicle_mot", expiryDate: "2027-09-24" },
];

export async function runKlo34HrExpiryBackfill(): Promise<{
  updated: number;
  skippedAlreadySet: number;
  skippedNotFoundOrAmbiguous: number;
}> {
  let updated = 0;
  let skippedAlreadySet = 0;
  let skippedNotFoundOrAmbiguous = 0;

  for (const row of KLO34_HR_EXPIRY_BACKFILL_ROWS) {
    const people = await db
      .select({ personId: personnelTable.id })
      .from(personnelTable)
      .innerJoin(usersTable, eq(personnelTable.userId, usersTable.id))
      .where(eq(usersTable.staffCode, row.staffCode));

    if (people.length !== 1) {
      skippedNotFoundOrAmbiguous++;
      logger.warn({
        staffCode: row.staffCode,
        name: row.name,
        category: row.category,
        matchedPeople: people.length,
      }, "KLO-34 HR expiry backfill skipped: staff code not found or ambiguous");
      continue;
    }

    const personId = people[0].personId;
    const matchedItems = await db
      .select({
        id: personnelItemsTable.id,
        expiryDate: personnelItemsTable.expiryDate,
      })
      .from(personnelItemsTable)
      .where(and(
        eq(personnelItemsTable.personId, personId),
        eq(personnelItemsTable.category, row.category),
        eq(personnelItemsTable.archived, false),
      ));

    if (matchedItems.length !== 1) {
      skippedNotFoundOrAmbiguous++;
      logger.warn({
        staffCode: row.staffCode,
        name: row.name,
        category: row.category,
        personId,
        matchedItems: matchedItems.length,
      }, "KLO-34 HR expiry backfill skipped: non-archived item missing or ambiguous");
      continue;
    }

    const item = matchedItems[0];
    if (item.expiryDate !== null) {
      skippedAlreadySet++;
      continue;
    }

    const [changed] = await db
      .update(personnelItemsTable)
      .set({ expiryDate: row.expiryDate })
      .where(and(
        eq(personnelItemsTable.id, item.id),
        isNull(personnelItemsTable.expiryDate),
        eq(personnelItemsTable.archived, false),
      ))
      .returning({ id: personnelItemsTable.id });

    if (changed) {
      updated++;
    } else {
      skippedAlreadySet++;
    }
  }

  logger.info({
    updated,
    skippedAlreadySet,
    skippedNotFoundOrAmbiguous,
  }, "KLO-34 HR expiry-date backfill summary");

  return { updated, skippedAlreadySet, skippedNotFoundOrAmbiguous };
}
