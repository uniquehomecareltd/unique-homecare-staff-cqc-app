import test from "node:test";
import assert from "node:assert/strict";
import { eq, inArray, sql } from "drizzle-orm";
import {
  accountRecoveryTokensTable,
  appDataSeedsTable,
  auditsTable,
  db,
  documentsTable,
  domainsTable,
  evidenceTable,
  improvementsTable,
  kloesTable,
  serviceFileScansTable,
  serviceReviewsTable,
  sessionsTable,
  staffInvitesTable,
  usersTable,
} from "@workspace/db";
import {
  KLO32_EVIDENCE_ROWS,
  KLO32_MAINTENANCE_SEED_KEY,
  KLO32_SERVICE_REVIEW_RESUME_2_SEED_KEY,
  KLO32_SERVICE_REVIEW_RESUME_SEED_KEY,
  runKlo32MaintenanceTx,
  runKlo32ServiceReviewResumeTx,
} from "./klo32Maintenance";

class RollbackSentinel extends Error {}

async function withRolledBackTx(fn: (tx: Parameters<typeof runKlo32MaintenanceTx>[0]) => Promise<void>) {
  try {
    await db.transaction(async (tx) => {
      await fn(tx);
      throw new RollbackSentinel();
    });
  } catch (err) {
    if (!(err instanceof RollbackSentinel)) throw err;
  }
}

async function seedFixture(tx: Parameters<typeof runKlo32MaintenanceTx>[0]) {
  // Clean relevant tables inside this rolled-back transaction so IDs are deterministic.
  await tx.execute(sql`
    TRUNCATE TABLE
      app_data_seeds,
      service_reviews,
      service_file_scans,
      audit_findings,
      audits,
      documents,
      evidence,
      improvements,
      kloes,
      domains,
      account_recovery_tokens,
      staff_invites,
      sessions,
      users
    RESTART IDENTITY CASCADE
  `);

  const future = new Date("2027-01-01T00:00:00Z");

  await tx.insert(usersTable).values([
    {
      id: "u-uh010",
      staffCode: "UH-010",
      firstName: "Kaili",
      lastName: "Guo",
      email: "kaili@example.invalid",
      role: "staff",
      passwordHash: "hash-010",
      forcePasswordChange: "false",
      isVisitMentor: true,
    },
    {
      id: "u-uh018",
      staffCode: "UH-018",
      firstName: "Chloe",
      lastName: "Carroll",
      email: "chloe.carroll.personal@example.invalid",
      role: "admin",
      passwordHash: "hash-018",
      forcePasswordChange: "false",
      isVisitMentor: true,
    },
    {
      id: "u-uh019",
      staffCode: "UH-019",
      firstName: "Chloe",
      lastName: null,
      email: "chloe.work@example.invalid",
      role: "admin",
      passwordHash: "hash-019",
      forcePasswordChange: "false",
      isVisitMentor: true,
    },
  ]);

  await tx.insert(sessionsTable).values([
    { sid: "s-010", expire: future, sess: { user: { id: "u-uh010", role: "staff" } } },
    { sid: "s-018", expire: future, sess: { user: { id: "u-uh018", role: "admin" } } },
    { sid: "s-019", expire: future, sess: { user: { id: "u-uh019", role: "admin" } } },
  ]);

  await tx.insert(accountRecoveryTokensTable).values([
    { id: "rt-010", userId: "u-uh010", tokenHash: "h1", expiresAt: future },
    { id: "rt-018", userId: "u-uh018", tokenHash: "h2", expiresAt: future },
    { id: "rt-019", userId: "u-uh019", tokenHash: "h3", expiresAt: future },
  ]);

  await tx.insert(staffInvitesTable).values([
    { id: "inv-010", email: "kaili@example.invalid", name: "Kaili", token: "t1", staffCode: "UH-010", expiresAt: future },
    { id: "inv-018", email: "chloe.carroll.personal@example.invalid", name: "Chloe C", token: "t2", staffCode: "UH-018", expiresAt: future },
    { id: "inv-019", email: "chloe.work@example.invalid", name: "Chloe", token: "t3", staffCode: "UH-019", expiresAt: future },
  ]);

  const dec18 = new Date("2026-12-18T15:36:06Z");
  const dec20 = new Date("2026-12-20T06:02:07Z");
  await tx.insert(documentsTable).values([
    { id: 5, fileName: "Online_Training.pdf", fileSize: 100, contentType: "application/pdf", objectPath: "/objects/uploads/5", status: "error", createdAt: dec18 },
    { id: 6, fileName: "Portal_Audit.pdf", fileSize: 100, contentType: "application/pdf", objectPath: "/objects/uploads/6", status: "error", createdAt: dec18 },
    { id: 7, fileName: "Staff_Training.pdf", fileSize: 100, contentType: "application/pdf", objectPath: "/objects/uploads/7", status: "error", createdAt: dec18 },
    { id: 8, fileName: "Staff_Training.pdf", fileSize: 100, contentType: "application/pdf", objectPath: "/objects/uploads/8", status: "done", createdAt: dec20 },
    { id: 9, fileName: "Portal_Audit.pdf", fileSize: 100, contentType: "application/pdf", objectPath: "/objects/uploads/9", status: "done", createdAt: dec20 },
    { id: 10, fileName: "Online_Training.pdf", fileSize: 100, contentType: "application/pdf", objectPath: "/objects/uploads/10", status: "done", createdAt: dec20 },
  ]);

  await tx.insert(serviceFileScansTable).values([
    { ref: "document:5", metadataHash: "fp5", status: "error" },
    { ref: "document:8", metadataHash: "fp8", status: "clean" },
  ]);

  await tx.insert(domainsTable).values([{ id: 1, name: "Safe", description: "Safe" }]);
  await tx.insert(kloesTable).values([
    { id: 2, domainId: 1, code: "S2", question: "S2 Q", rating: "Outstanding" },
    { id: 5, domainId: 1, code: "S5", question: "S5 Q", rating: "Good" },
    { id: 6, domainId: 1, code: "E1", question: "E1 Q", rating: "Good" },
    { id: 7, domainId: 1, code: "E2", question: "E2 Q", rating: "Good" },
    { id: 17, domainId: 1, code: "W1", question: "W1 Q", rating: "Good" },
  ]);

  await tx.insert(improvementsTable).values([
    { id: 2, identifiedDate: "2026-08-01", title: "Introducing a new KLOE portal", source: "CQC learning", impact: "portal impact", status: "Open", targetReviewDate: "2026-10-31" },
    { id: 3, identifiedDate: "2026-12-19", title: "Open with null target", source: "Audit", impact: "impact", status: "Open", targetReviewDate: null },
    { id: 4, identifiedDate: "2026-12-20", title: "Open with target", source: "Audit", impact: "impact", status: "Open", targetReviewDate: "2026-12-31" },
    { id: 5, identifiedDate: "2026-12-20", title: "Monitoring with null target", source: "Audit", impact: "impact", status: "Monitoring", targetReviewDate: null },
    { id: 62, identifiedDate: "2026-07-01", title: "Suspected leg infection", source: "Incident", impact: "impact", status: "Completed", targetReviewDate: null },
    { id: 101, identifiedDate: "2026-08-01", title: "Suspected urine infection", source: "Incident", impact: "impact", status: "Completed", targetReviewDate: null },
  ]);

  await tx.insert(serviceReviewsTable).values({
    id: 1,
    enabled: 1,
    version: 74,
    status: "failed",
    error: "AI returned an unverified service-review citation or unsupported partial-source gap.",
    cursor: 2,
    intermediate: [{ type: "supported", summary: "kept", sourceRefs: ["evidence:1"], kloeQuestionId: null }],
    included: [{ ref: "evidence:1", hash: "h1", label: "Evidence 1", href: "/evidence/1" }],
    stepAttempts: 1,
  });
}

test("runKlo32MaintenanceTx applies all steps atomically and is idempotent", async () => {
  await withRolledBackTx(async (tx) => {
    await seedFixture(tx);

    const summary = await runKlo32MaintenanceTx(tx);
    assert.equal(summary.skipped, false);
    assert.deepEqual(summary.archivedStaffCodes.sort(), ["UH-010", "UH-019"]);
    assert.deepEqual(summary.deletedErrorDocIds.sort(), [5, 6, 7]);
    assert.equal(summary.closedImprovement2, true);
    assert.equal(summary.openTargetsUpdated, 1);
    assert.equal(summary.monitoringTargetsUpdated, 1);
    assert.equal(summary.insertedEvidenceIds.length, KLO32_EVIDENCE_ROWS.length);
    assert.equal(summary.skippedS5InfectionRow, false);
    assert.equal(summary.resumedServiceReview, true);

    // Users: UH-010 & UH-019 archived with passwords untouched; UH-018 untouched
    const users = await tx.select().from(usersTable).where(inArray(usersTable.staffCode, ["UH-010", "UH-018", "UH-019"]));
    const byCode = Object.fromEntries(users.map((u) => [u.staffCode!, u]));
    assert.ok(byCode["UH-010"].archivedAt);
    assert.equal(byCode["UH-010"].isVisitMentor, false);
    assert.equal(byCode["UH-010"].passwordHash, "hash-010");
    assert.ok(byCode["UH-019"].archivedAt);
    assert.equal(byCode["UH-019"].isVisitMentor, false);
    assert.equal(byCode["UH-019"].passwordHash, "hash-019");
    assert.equal(byCode["UH-018"].archivedAt, null);
    assert.equal(byCode["UH-018"].isVisitMentor, true);

    // Sessions, recovery tokens, invites retired only for UH-010 & UH-019
    const remainingSessions = await tx.select({ sid: sessionsTable.sid }).from(sessionsTable);
    assert.deepEqual(remainingSessions.map((s) => s.sid), ["s-018"]);

    const tokens = await tx.select().from(accountRecoveryTokensTable);
    assert.ok(tokens.find((t) => t.id === "rt-010")?.revokedAt);
    assert.ok(tokens.find((t) => t.id === "rt-019")?.revokedAt);
    assert.equal(tokens.find((t) => t.id === "rt-018")?.revokedAt, null);

    const invites = await tx.select().from(staffInvitesTable);
    assert.ok(invites.find((i) => i.id === "inv-010")?.usedAt);
    assert.ok(invites.find((i) => i.id === "inv-019")?.usedAt);
    assert.equal(invites.find((i) => i.id === "inv-018")?.usedAt, null);

    // Documents: 5, 6, 7 removed; 8, 9, 10 preserved; scan for document:5 removed
    const docs = await tx.select({ id: documentsTable.id }).from(documentsTable);
    assert.deepEqual(docs.map((d) => d.id).sort((a, b) => a - b), [8, 9, 10]);
    const scans = await tx.select({ ref: serviceFileScansTable.ref }).from(serviceFileScansTable);
    assert.deepEqual(scans.map((s) => s.ref), ["document:8"]);

    // Improvements
    const [imp2] = await tx.select().from(improvementsTable).where(eq(improvementsTable.id, 2));
    assert.equal(imp2.status, "Completed");
    assert.match(imp2.reviewResult ?? "", /Completed 21\/12\/2026/);
    const [imp3] = await tx.select().from(improvementsTable).where(eq(improvementsTable.id, 3));
    assert.equal(imp3.targetReviewDate, "2026-12-31");
    const [imp5] = await tx.select().from(improvementsTable).where(eq(improvementsTable.id, 5));
    assert.equal(imp5.targetReviewDate, "2027-03-31");

    // Service review resumed with completed passes preserved
    const [sr] = await tx.select().from(serviceReviewsTable).where(eq(serviceReviewsTable.id, 1));
    assert.equal(sr.status, "pending");
    assert.equal(sr.error, null);
    assert.equal(sr.stepAttempts, 0);
    assert.equal(sr.cursor, 2);
    assert.equal(sr.intermediate.length, 1);
    assert.equal(sr.included.length, 1);

    // Seed key recorded; second run skips cleanly
    const [seed] = await tx.select().from(appDataSeedsTable).where(eq(appDataSeedsTable.key, KLO32_MAINTENANCE_SEED_KEY));
    assert.ok(seed);
    const second = await runKlo32MaintenanceTx(tx);
    assert.equal(second.skipped, true);
  });
});

test("runKlo32MaintenanceTx throws if a guard fails (e.g. referenced error document)", async () => {
  await withRolledBackTx(async (tx) => {
    await seedFixture(tx);
    await tx.insert(auditsTable).values({
      title: "Linked audit",
      auditDate: "2026-12-18",
      reportDocumentId: 5,
    });

    await assert.rejects(() => runKlo32MaintenanceTx(tx), /referenced by audits or audit_findings/);
  });
});

test("runKlo32MaintenanceTx skips S5 infection row if improvements #62/#101 are not Completed", async () => {
  await withRolledBackTx(async (tx) => {
    await seedFixture(tx);
    await tx.update(improvementsTable).set({ status: "Monitoring" }).where(eq(improvementsTable.id, 62));

    const summary = await runKlo32MaintenanceTx(tx);
    assert.equal(summary.skippedS5InfectionRow, true);
    assert.equal(summary.insertedEvidenceIds.length, KLO32_EVIDENCE_ROWS.length - 1);
  });
});

test("runKlo32ServiceReviewResumeTx resumes failed DB-query review preserving progress and is one-time", async () => {
  await withRolledBackTx(async (tx) => {
    await seedFixture(tx);
    const savedNodes = [{ ids: [0], summary: "node-1" }];
    await tx
      .update(serviceReviewsTable)
      .set({
        version: 94,
        status: "failed",
        error: 'Failed query: select "id" from "actions" order by "actions"."id"\nparams: ',
        cursor: 18,
        fingerprint: "fp-preserved-123",
        synthesisNodes: savedNodes,
        stepAttempts: 1,
        retryAvailableAt: new Date("2026-12-21T12:35:00Z"),
        leaseToken: null,
        leaseUntil: null,
      })
      .where(eq(serviceReviewsTable.id, 1));

    const res = await runKlo32ServiceReviewResumeTx(tx);
    assert.deepEqual(res, { skipped: false, resumed: true, recordedReady: false });

    const [sr] = await tx.select().from(serviceReviewsTable).where(eq(serviceReviewsTable.id, 1));
    assert.equal(sr.status, "pending");
    assert.equal(sr.error, null);
    assert.equal(sr.stepAttempts, 0);
    assert.equal(sr.retryAvailableAt, null);
    assert.equal(sr.leaseToken, null);
    assert.equal(sr.leaseUntil, null);
    assert.equal(sr.version, 95);
    assert.equal(sr.cursor, 18);
    assert.equal(sr.fingerprint, "fp-preserved-123");
    assert.equal(sr.intermediate.length, 1);
    assert.equal(sr.included.length, 1);
    assert.deepEqual(sr.synthesisNodes, savedNodes);

    const [seed] = await tx
      .select()
      .from(appDataSeedsTable)
      .where(eq(appDataSeedsTable.key, KLO32_SERVICE_REVIEW_RESUME_SEED_KEY));
    assert.ok(seed);

    // Second call skips immediately
    const second = await runKlo32ServiceReviewResumeTx(tx);
    assert.deepEqual(second, { skipped: true, resumed: false, recordedReady: false });
  });
});

test("runKlo32ServiceReviewResumeTx does nothing and leaves seed unset on non-matching error or active lease", async () => {
  await withRolledBackTx(async (tx) => {
    await seedFixture(tx);
    await tx
      .update(serviceReviewsTable)
      .set({ status: "failed", error: "Some other error", leaseToken: null, leaseUntil: null })
      .where(eq(serviceReviewsTable.id, 1));

    const r1 = await runKlo32ServiceReviewResumeTx(tx);
    assert.deepEqual(r1, { skipped: false, resumed: false, recordedReady: false });
    const seeds1 = await tx
      .select()
      .from(appDataSeedsTable)
      .where(eq(appDataSeedsTable.key, KLO32_SERVICE_REVIEW_RESUME_SEED_KEY));
    assert.equal(seeds1.length, 0);

    // Active lease blocks resume and does not set seed key
    await tx
      .update(serviceReviewsTable)
      .set({
        status: "failed",
        error: "Failed query: select * from actions",
        leaseToken: "active-lease",
        leaseUntil: new Date(Date.now() + 60_000),
      })
      .where(eq(serviceReviewsTable.id, 1));

    const r2 = await runKlo32ServiceReviewResumeTx(tx);
    assert.deepEqual(r2, { skipped: false, resumed: false, recordedReady: false });
    const seeds2 = await tx
      .select()
      .from(appDataSeedsTable)
      .where(eq(appDataSeedsTable.key, KLO32_SERVICE_REVIEW_RESUME_SEED_KEY));
    assert.equal(seeds2.length, 0);
  });
});

test("runKlo32ServiceReviewResumeTx records seed key without modifying row when status is ready", async () => {
  await withRolledBackTx(async (tx) => {
    await seedFixture(tx);
    await tx
      .update(serviceReviewsTable)
      .set({ status: "ready", error: null, version: 120 })
      .where(eq(serviceReviewsTable.id, 1));

    const res = await runKlo32ServiceReviewResumeTx(tx);
    assert.deepEqual(res, { skipped: false, resumed: false, recordedReady: true });

    const [sr] = await tx.select().from(serviceReviewsTable).where(eq(serviceReviewsTable.id, 1));
    assert.equal(sr.status, "ready");
    assert.equal(sr.version, 120);

    const [seed] = await tx
      .select()
      .from(appDataSeedsTable)
      .where(eq(appDataSeedsTable.key, KLO32_SERVICE_REVIEW_RESUME_SEED_KEY));
    assert.ok(seed);
  });
});

test("runKlo32ServiceReviewResumeTx with resume-2 seed key resumes even when resume-1 key is already applied", async () => {
  await withRolledBackTx(async (tx) => {
    await seedFixture(tx);
    await tx.insert(appDataSeedsTable).values({ key: KLO32_SERVICE_REVIEW_RESUME_SEED_KEY });
    await tx
      .update(serviceReviewsTable)
      .set({
        version: 97,
        status: "failed",
        error: 'Failed query: select "id" from "kloe_questions" order by "kloe_questions"."id"\nparams: ',
        cursor: 19,
        fingerprint: "fp-resume-2",
        stepAttempts: 1,
        leaseToken: null,
        leaseUntil: null,
      })
      .where(eq(serviceReviewsTable.id, 1));

    const firstKeyRes = await runKlo32ServiceReviewResumeTx(tx, KLO32_SERVICE_REVIEW_RESUME_SEED_KEY);
    assert.equal(firstKeyRes.skipped, true);

    const secondKeyRes = await runKlo32ServiceReviewResumeTx(tx, KLO32_SERVICE_REVIEW_RESUME_2_SEED_KEY);
    assert.deepEqual(secondKeyRes, { skipped: false, resumed: true, recordedReady: false });

    const [sr] = await tx.select().from(serviceReviewsTable).where(eq(serviceReviewsTable.id, 1));
    assert.equal(sr.status, "pending");
    assert.equal(sr.error, null);
    assert.equal(sr.stepAttempts, 0);
    assert.equal(sr.version, 98);
    assert.equal(sr.cursor, 19);
    assert.equal(sr.fingerprint, "fp-resume-2");

    const [seed2] = await tx
      .select()
      .from(appDataSeedsTable)
      .where(eq(appDataSeedsTable.key, KLO32_SERVICE_REVIEW_RESUME_2_SEED_KEY));
    assert.ok(seed2);
  });
});
