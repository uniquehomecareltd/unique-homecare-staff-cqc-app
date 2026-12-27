import bcrypt from "bcryptjs";
import { db, pool } from "@workspace/db";
import { appDataSeedsTable, domainsTable, kloeQuestionsTable, kloesTable, questionnairesTable, questionnaireAnswersTable, responsiveCareTable, staffInvitesTable, usersTable } from "@workspace/db";
import { and, eq, sql } from "drizzle-orm";
import { CQC_QUESTIONS } from "./cqcSeedData";
import { CQC_DOMAINS, CQC_KLOES } from "./kloeSeedData";
import { logger } from "./logger";
import { bootstrapSchema } from "./schemaBootstrap";
import { ensureLoginAttemptTable } from "./login-attempt-limiter";
import { ensureImportGuardTables } from "./replitImportGuard";
import { noteOwnerBootstrapState } from "./ownerBootstrap";
import { restoreStoredObjectsFromDatabase } from "./localObjectStore";
import { retrySourceCleanup } from "./clientSourceDocuments";
import { migrateClientProfileShares } from "./clientProfileShareMigration";
import { migrateClientCrossChecks } from "./clientCrossCheckMigration";
import { migrateClientDocumentDrafts } from "./clientDocumentDraftMigration";
import { migrateCarePlanPreviews } from "./carePlanPreviewMigration";
import { migrateServiceReviews } from "./serviceReviewMigration";
import { startServiceReviewBackgroundWorker } from "./serviceReviewAdvance";
import { migrateAuditDrafts } from "./auditDraftMigration";
import { migrateCarePlanScanColumns, migrateSourceScanColumns } from "./sourceScanMigration";
import { migrateManagerDataReviews } from "./managerDataReviewMigration";
import { migrateCareClientArchiveColumns } from "./careClientArchiveMigration";
import { runKlo32Maintenance } from "./klo32Maintenance";
import { runKlo33Maintenance } from "./klo33Maintenance";
import { runKlo34HrExpiryBackfill } from "./klo34HrExpiryBackfill";

const SEED_ADMIN = [
  { firstName: "Michelle", lastName: "Thompson", email: "michelle.thompson@unique-homecare.co.uk" },
];

const SEED_STAFF = [
  { firstName: "Courtney", lastName: "Basterfield", email: "courtney.b_@hotmail.co.uk" },
  { firstName: "Millie",   lastName: "Blackburn",   email: "blackburnmillie99@gmail.com" },
  { firstName: "Anna",     lastName: "Burkill",     email: "annaburkill@hotmail.co.uk" },
  { firstName: "Chloe",    lastName: "Carroll",     email: "chloecdlp2@gmail.com" },
  { firstName: "Gemma",    lastName: "Coates",      email: "gemmacookson@hotmail.co.uk" },
  { firstName: "Jill",     lastName: "Dixon",       email: "jillormesher@hotmail.com" },
  { firstName: "James",    lastName: "Duffin",      email: "jduff0@hotmail.co.uk" },
  { firstName: "Ann",      lastName: "Goode",       email: "ann.goode@hotmail.com" },
  { firstName: "Kaili",    lastName: "Guo",         email: "kailiguo26@icloud.com" },
  { firstName: "Beth",     lastName: "Hartley",     email: "bethhartley96@gmail.com" },
  { firstName: "Janet",    lastName: "Holt",        email: "janomm@icloud.com" },
  { firstName: "Annie",    lastName: "Hopton",      email: "sweetpea190164@sky.com" },
  { firstName: "Matthew",  lastName: "Lee",         email: "mlee6473@yahoo.co.uk" },
  { firstName: "Sharon",   lastName: "McDonald",    email: "shazmc2702@gmail.com" },
  { firstName: "Lawal",    lastName: "Odunayo",     email: "odunayo.lawal58@gmail.com" },
  { firstName: "Ellie",    lastName: "Owens",       email: "elliemayowens4409@gmail.com" },
  { firstName: "Andrew",   lastName: "Parnell",     email: "cojax_88@hotmail.co.uk" },
  { firstName: "Metin",    lastName: "Selvi",       email: "theselvi1234@gmail.com" },
  { firstName: "Cheryl",   lastName: "Sodeau",      email: "cheryldawnobrien@live.com" },
  { firstName: "Lauren",   lastName: "Turner",      email: "laurenturnerxox1@gmail.com" },
  { firstName: "Martin",   lastName: "Walsworth",   email: "martinwalsworth@hotmail.com" },
];

export async function runStartupTasks(): Promise<void> {
  const { importedExisting } = await bootstrapSchema();
  await ensureLoginAttemptTable();
  await ensureImportGuardTables();
  await pool.query("DELETE FROM replit_import_chunks");
  const restored = await restoreStoredObjectsFromDatabase();
  if (restored > 0) logger.info({ restored }, "Restored uploaded files from PostgreSQL");
  await migrateCareClientArchiveColumns();
  await migrateClientProfileShares();
  await migrateClientCrossChecks();
  await migrateClientDocumentDrafts();
  await migrateServiceReviews();
  await migrateAuditDrafts();
  await migrateManagerDataReviews();
  // Run before opening the listener. CREATE is for fresh installations; ALTER
  // upgrades existing pre-scan plans in place, quarantining them by default.
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS care_client_plans (
      id serial PRIMARY KEY,
      client_id integer NOT NULL REFERENCES care_clients(id) ON DELETE CASCADE,
      file_name varchar(255) NOT NULL,
      file_size integer NOT NULL,
      content_type varchar(120) NOT NULL,
      object_key varchar(100) NOT NULL UNIQUE DEFAULT gen_random_uuid(),
      extracted_text text NOT NULL,
      plan_date date,
      malware_status text NOT NULL DEFAULT 'pending',
      malware_scanned_at timestamptz,
      malware_scan_started_at timestamptz,
      malware_scan_token uuid,
      uploaded_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  await migrateCarePlanScanColumns();
  await db.execute(sql`ALTER TABLE care_client_plans DROP CONSTRAINT IF EXISTS care_plan_malware_status_check`);
  await db.execute(sql`ALTER TABLE care_client_plans ADD CONSTRAINT care_plan_malware_status_check CHECK (malware_status in ('pending', 'clean', 'rejected', 'error', 'unscanned'))`);
  await migrateCarePlanPreviews();
  await db.execute(sql`CREATE INDEX IF NOT EXISTS care_plan_client_idx ON care_client_plans(client_id)`);
  // Additive and idempotent: existing installations may predate source originals.
  // Fail startup rather than serving profiles without the metadata table.
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS client_source_documents (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      client_id uuid NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
      file_name varchar(255) NOT NULL,
      file_size integer NOT NULL,
      content_type varchar(120) NOT NULL,
      object_key uuid NOT NULL UNIQUE,
      scan_status text NOT NULL DEFAULT 'pending',
      scanned_at timestamptz,
      scan_started_at timestamptz,
      scan_token uuid,
      uploaded_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  await migrateSourceScanColumns();
  await db.execute(sql`CREATE INDEX IF NOT EXISTS client_source_documents_client_idx ON client_source_documents(client_id)`);
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS client_source_cleanup (
      object_key uuid PRIMARY KEY,
      enqueued_at timestamptz NOT NULL DEFAULT now(),
      attempts integer NOT NULL DEFAULT 0,
      last_attempt_at timestamptz
    )
  `);
  // Retry only this namespace. One bounded batch per tick prevents overlapping
  // retries; each key remains durable until object removal succeeds.
  await retrySourceCleanup();
  let active = false;
  setInterval(() => {
    if (active) return;
    active = true;
    retrySourceCleanup()
      .catch((err) => logger.error({ err }, "Private source cleanup retry failed"))
      .finally(() => { active = false; });
  }, 60_000).unref();
  try {
    await seedDomainsAndKloesIfEmpty();
    await seedKloeQuestionsIfEmpty();
    if (!importedExisting) {
      await seedResponsiveCareExamples();
      await ensureStaffCodes();
    } else {
      const [{ count }] = await db.select({ count: sql<number>`COUNT(*)::int` }).from(usersTable);
      if (count === 0) {
        logger.info("No staff accounts yet — skipping default PIN seed");
      } else {
        logger.info({ count }, "Existing users found — skipping staff seed and PIN reset");
        await seedResponsiveCareExamples();
        await ensureStaffCodes();
      }
    }
    await requireBaselineManagerPinChange();
    await noteOwnerBootstrapState();
  } catch (err) {
    logger.error({ err }, "Startup tasks failed");
  }
  try {
    await runKlo32Maintenance();
  } catch (err) {
    logger.error({ err }, "KLO-32 startup maintenance failed");
  }
  try {
    await runKlo33Maintenance();
  } catch (err) {
    logger.error({ err }, "KLO-33 startup maintenance failed");
  }
  try {
    await runKlo34HrExpiryBackfill();
  } catch (err) {
    logger.error({ err }, "KLO-34 HR expiry backfill failed");
  }
  startServiceReviewBackgroundWorker();
}

async function seedResponsiveCareExamples(): Promise<void> {
  const seedKey = "responsive-care-initial-examples-v1";
  const [applied] = await db
    .select({ key: appDataSeedsTable.key })
    .from(appDataSeedsTable)
    .where(eq(appDataSeedsTable.key, seedKey));
  if (applied) return;

  const examples = [
    {
      seedKey: "responsive-tony-earlier-visits",
      clientName: "Tony",
      requestIdentified: "Tony’s daughter Teresa asked for his visits to take place earlier in the day.",
      raisedBy: "Family",
      triggerType: "Client request",
      actionTaken: "We reviewed the schedule and moved his visit times earlier while maintaining the same familiar care team.",
      decisionParticipants: "Tony’s daughter Teresa and the care scheduling team",
      differenceMade: "His care fitted better around his preferred routine without affecting continuity.",
      outcomeDirection: "Improved",
      impactAreas: ["Choice", "Continuity"],
      status: "Completed",
    },
    {
      seedKey: "responsive-pat-barton-continuity",
      clientName: "Pat Barton",
      requestIdentified: "Following James leaving the service and the unexpected death of Martin, there was a risk of disruption to Pat’s familiar care team.",
      raisedBy: "Staff",
      triggerType: "Changing circumstances",
      actionTaken: "We worked with Pat’s daughter and another homecare provider and adjusted visit times so Pat could continue receiving support from familiar, consistent care professionals.",
      decisionParticipants: "Pat’s daughter, the homecare team and another homecare provider",
      differenceMade: "Disruption was reduced and continuity with familiar care professionals was maintained.",
      outcomeDirection: "Maintained",
      impactAreas: ["Continuity", "Wellbeing"],
      status: "Completed",
    },
    {
      seedKey: "responsive-kathleen-pogson-deterioration",
      clientName: "Kathleen Pogson",
      requestIdentified: "Kathleen’s son contacted us because Kathleen had deteriorated and family members who would normally provide additional support were unwell.",
      raisedBy: "Family",
      triggerType: "Deterioration",
      actionTaken: "We immediately increased her visits so the additional care she needed could be provided without delay.",
      decisionParticipants: "Kathleen’s son and the homecare team",
      responseSpeed: "Immediately",
      differenceMade: "The additional support helped maintain her safety, comfort and continuity of care.",
      outcomeDirection: "Maintained",
      impactAreas: ["Safety", "Continuity", "Wellbeing"],
      status: "Completed",
    },
    {
      seedKey: "responsive-client-following-fall",
      clientName: "Client following a fall",
      requestIdentified: "Following a fall, we identified that the client needed additional support later in the day to make sure she was safely settled for bed.",
      raisedBy: "Staff",
      triggerType: "Increased risk",
      actionTaken: "We reviewed her weekly care allowance and reorganised the visit schedule so more visits could be provided within the same overall allocation.",
      decisionParticipants: "The client and the homecare team",
      differenceMade: "Support was targeted at the time of greatest risk, helping reduce the risk of further falls.",
      outcomeDirection: "Improved",
      impactAreas: ["Safety", "Independence"],
      status: "Completed",
    },
  ];

  await db.transaction(async (tx) => {
    for (const example of examples) {
      await tx
        .insert(responsiveCareTable)
        .values(example)
        .onConflictDoUpdate({
          target: responsiveCareTable.seedKey,
          set: { outcomeDirection: example.outcomeDirection },
        });
    }
    await tx.insert(appDataSeedsTable).values({ key: seedKey });
  });
}

function nextStaffCode(usedCodes: Set<string>): string {
  let number = 1;
  while (usedCodes.has(`UH-${String(number).padStart(3, "0")}`)) number++;
  const staffCode = `UH-${String(number).padStart(3, "0")}`;
  usedCodes.add(staffCode);
  return staffCode;
}

async function ensureStaffCodes(): Promise<void> {
  const [users, invites] = await Promise.all([
    db.select({ id: usersTable.id, staffCode: usersTable.staffCode }).from(usersTable),
    db.select({ id: staffInvitesTable.id, staffCode: staffInvitesTable.staffCode }).from(staffInvitesTable),
  ]);
  const usedCodes = new Set(
    [...users, ...invites]
      .map((record) => record.staffCode?.toUpperCase())
      .filter((staffCode): staffCode is string => Boolean(staffCode)),
  );
  let assigned = 0;

  for (const user of users) {
    if (user.staffCode) continue;
    await db
      .update(usersTable)
      .set({ staffCode: nextStaffCode(usedCodes) })
      .where(eq(usersTable.id, user.id));
    assigned++;
  }

  for (const invite of invites) {
    if (invite.staffCode) continue;
    await db
      .update(staffInvitesTable)
      .set({ staffCode: nextStaffCode(usedCodes) })
      .where(eq(staffInvitesTable.id, invite.id));
    assigned++;
  }

  if (assigned > 0) logger.info({ assigned }, "Assigned staff codes to existing accounts and invites");
}

async function seedDomainsAndKloesIfEmpty(): Promise<void> {
  const [{ domainCount }] = await db
    .select({ domainCount: sql<number>`COUNT(*)::int` })
    .from(domainsTable);
  if (domainCount === 0) {
    await db.insert(domainsTable).values([...CQC_DOMAINS]);
    logger.info({ inserted: CQC_DOMAINS.length }, "CQC domains seeded");
  }

  const [{ kloeCount }] = await db
    .select({ kloeCount: sql<number>`COUNT(*)::int` })
    .from(kloesTable);
  if (kloeCount === 0) {
    await db.insert(kloesTable).values([...CQC_KLOES]);
    await db.execute(sql`SELECT setval(pg_get_serial_sequence('kloes', 'id'), (SELECT MAX(id) FROM kloes))`);
    await db.execute(sql`SELECT setval(pg_get_serial_sequence('domains', 'id'), (SELECT MAX(id) FROM domains))`);
    logger.info({ inserted: CQC_KLOES.length }, "CQC KLOEs seeded");
  }
}

async function seedKloeQuestionsIfEmpty(): Promise<void> {
  const [{ count }] = await db
    .select({ count: sql<number>`COUNT(*)::int` })
    .from(kloeQuestionsTable);

  if (count > 0) {
    logger.info({ count }, "kloe_questions already seeded — skipping");
    return;
  }

  logger.info("kloe_questions is empty — seeding 101 CQC questions");

  const answered = await db
    .select({ count: sql<number>`COUNT(*)::int` })
    .from(questionnaireAnswersTable);

  if (answered[0].count === 0) {
    await db.delete(questionnairesTable);
    logger.info("Cleared demo questionnaires (no answers existed)");
  }

  const CHUNK = 20;
  let inserted = 0;
  for (let i = 0; i < CQC_QUESTIONS.length; i += CHUNK) {
    const chunk = CQC_QUESTIONS.slice(i, i + CHUNK);
    await db.insert(kloeQuestionsTable).values(chunk);
    inserted += chunk.length;
  }

  logger.info({ inserted }, "CQC questions seeded successfully");
}

async function requireBaselineManagerPinChange(): Promise<void> {
  const updated = await db.update(usersTable)
    .set({ forcePasswordChange: "true" })
    .where(and(
      eq(usersTable.email, "michelle.thompson@unique-homecare.co.uk"),
      eq(usersTable.staffCode, "UH-001"),
      eq(usersTable.role, "admin"),
    ))
    .returning({ id: usersTable.id });
  if (updated.length > 0) logger.info("Baseline manager must change PIN on next sign-in");
}

async function seedStaffMembers(): Promise<void> {
  const [{ count }] = await db
    .select({ count: sql<number>`COUNT(*)::int` })
    .from(usersTable);
  if (count > 0) {
    logger.info({ count }, "users already present — skipping staff seed");
    return;
  }

  const pinHash = await bcrypt.hash("0000", 12);

  for (const a of SEED_ADMIN) {
    await db
      .insert(usersTable)
      .values({ email: a.email, firstName: a.firstName, lastName: a.lastName, passwordHash: pinHash, role: "admin", forcePasswordChange: "true" })
      .onConflictDoUpdate({
        target: usersTable.email,
        set: { role: "admin" },
      });
  }

  let inserted = 0;
  for (const s of SEED_STAFF) {
    const result = await db
      .insert(usersTable)
      .values({ email: s.email, firstName: s.firstName, lastName: s.lastName, passwordHash: pinHash, role: "staff", forcePasswordChange: "true" })
      .onConflictDoNothing({ target: usersTable.email });
    if (result.rowCount && result.rowCount > 0) inserted++;
  }
  if (inserted > 0) logger.info({ inserted }, "Staff members seeded");
  else logger.info("Staff members already present — skipping seed");
}

// One-time migration: reset any user whose password is NOT already `0000`
// to `0000` if they still have forcePasswordChange = 'true'.
// This ensures existing accounts created before PIN auth are migrated.
async function migrateToPinAuth(): Promise<void> {
  const pinHash = await bcrypt.hash("0000", 12);
  const allUsers = await db.select().from(usersTable);
  let migrated = 0;
  for (const u of allUsers) {
    if (u.forcePasswordChange !== "true") continue; // already set their own PIN
    if (!u.passwordHash) {
      await db.update(usersTable).set({ passwordHash: pinHash }).where(eq(usersTable.id, u.id));
      migrated++;
      continue;
    }
    const alreadyDefault = await bcrypt.compare("0000", u.passwordHash);
    if (!alreadyDefault) {
      await db.update(usersTable).set({ passwordHash: pinHash }).where(eq(usersTable.id, u.id));
      migrated++;
    }
  }
  if (migrated > 0) logger.info({ migrated }, "Migrated users to PIN auth (reset to 0000)");
  else logger.info("All users already on PIN auth — no migration needed");
}
