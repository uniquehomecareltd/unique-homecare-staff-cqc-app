import test from "node:test";
import assert from "node:assert/strict";
import { eq, sql } from "drizzle-orm";
import {
  appDataSeedsTable,
  auditFindingsTable,
  auditsTable,
  db,
  domainsTable,
  kloesTable,
  responsiveCareTable,
} from "@workspace/db";
import {
  KLO33_AUDIT_ROWS,
  KLO33_MAINTENANCE_SEED_KEY,
  KLO33_RESPONSIVE_CARE_ROWS,
  runKlo33MaintenanceTx,
} from "./klo33Maintenance";

class RollbackSentinel extends Error {}

async function withRolledBackTx(fn: (tx: Parameters<typeof runKlo33MaintenanceTx>[0]) => Promise<void>) {
  try {
    await db.transaction(async (tx) => {
      await fn(tx);
      throw new RollbackSentinel();
    });
  } catch (err) {
    if (!(err instanceof RollbackSentinel)) throw err;
  }
}

async function seedFixture(tx: Parameters<typeof runKlo33MaintenanceTx>[0]) {
  await tx.execute(sql`
    TRUNCATE TABLE
      app_data_seeds,
      audit_findings,
      audits,
      responsive_care,
      kloes,
      domains
    RESTART IDENTITY CASCADE
  `);

  await tx.insert(domainsTable).values([{ id: 1, name: "Safe", description: "Safe" }]);
  await tx.insert(kloesTable).values([
    { id: 2, domainId: 1, code: "S2", question: "S2 Q", rating: "Outstanding" },
    { id: 14, domainId: 1, code: "R1", question: "R1 Q", rating: "Good" },
    { id: 16, domainId: 1, code: "R3", question: "R3 Q", rating: "Good" },
  ]);

  // Existing row #6 (Amy Walton) must remain untouched
  await tx.insert(responsiveCareTable).values({
    id: 6,
    clientName: "Amy Walton",
    identifiedDate: "2026-09-28",
    requestIdentified: "Existing Amy Walton record",
    raisedBy: "Staff",
    triggerType: "Other",
    actionTaken: "Existing action",
    differenceMade: "Existing difference",
    outcomeDirection: "Not yet known",
    impactAreas: ["Safety"],
    status: "Open",
    kloeId: null,
  });
  await tx.execute(sql`SELECT setval(pg_get_serial_sequence('responsive_care', 'id'), 11)`);
}

test("runKlo33MaintenanceTx inserts all 11 Responsive Care and 10 Audit rows cleanly and is idempotent", async () => {
  await withRolledBackTx(async (tx) => {
    await seedFixture(tx);

    assert.equal(KLO33_RESPONSIVE_CARE_ROWS.length, 11);
    assert.equal(KLO33_AUDIT_ROWS.length, 10);

    const summary = await runKlo33MaintenanceTx(tx);
    assert.equal(summary.skipped, false);
    assert.equal(summary.insertedResponsiveCare.length, 11);
    assert.equal(summary.skippedResponsiveCare.length, 0);
    assert.equal(summary.insertedAudits.length, 10);
    assert.equal(summary.skippedAudits.length, 0);

    // Amy Walton #6 untouched
    const [amy] = await tx.select().from(responsiveCareTable).where(eq(responsiveCareTable.id, 6));
    assert.equal(amy.clientName, "Amy Walton");
    assert.equal(amy.requestIdentified, "Existing Amy Walton record");
    assert.equal(amy.status, "Open");

    // Verify Responsive Care mappings
    const rcRows = await tx.select().from(responsiveCareTable);
    assert.equal(rcRows.length, 12); // Amy #6 + 11 new
    const rc01 = rcRows.find((r) => r.seedKey === "klo33-rc-2026-01");
    assert.ok(rc01);
    assert.equal(rc01.clientName, "Margot Churchill");
    assert.equal(rc01.kloeId, 14); // R1
    assert.deepEqual(rc01.impactAreas, []);
    assert.equal(rc01.implementedDate, null);
    assert.equal(rc01.decisionParticipants, null);
    assert.equal(rc01.responseSpeed, null);

    const rc08 = rcRows.find((r) => r.seedKey === "klo33-rc-2026-08");
    assert.ok(rc08);
    assert.equal(rc08.kloeId, 2); // S2

    const rc10 = rcRows.find((r) => r.seedKey === "klo33-rc-2026-10");
    assert.ok(rc10);
    assert.equal(rc10.kloeId, 16); // R3

    // Verify Audit mappings: all inspection/internal, overallRating null, conductedBy null, no audit_findings
    const auditRows = await tx.select().from(auditsTable);
    assert.equal(auditRows.length, 10);
    for (const a of auditRows) {
      assert.equal(a.recordKind, "inspection");
      assert.equal(a.inspectionType, "internal");
      assert.equal(a.overallRating, null);
      assert.equal(a.conductedBy, null);
    }
    const findings = await tx.select().from(auditFindingsTable);
    assert.equal(findings.length, 0);

    // Seed recorded and second call skips immediately
    const [seed] = await tx
      .select()
      .from(appDataSeedsTable)
      .where(eq(appDataSeedsTable.key, KLO33_MAINTENANCE_SEED_KEY));
    assert.ok(seed);

    const second = await runKlo33MaintenanceTx(tx);
    assert.equal(second.skipped, true);
  });
});

test("runKlo33MaintenanceTx enforces duplicate guards and skips Bampton client rows without updating existing rows", async () => {
  await withRolledBackTx(async (tx) => {
    await seedFixture(tx);

    // Pre-insert duplicates: one by seedKey, one by trimmed case-insensitive clientName+identifiedDate, one audit by title
    await tx.insert(responsiveCareTable).values([
      {
        seedKey: "klo33-rc-2026-01",
        clientName: "Original Margot",
        identifiedDate: "2026-02-27",
        requestIdentified: "Existing by seedKey",
        raisedBy: "Family",
        triggerType: "Family feedback",
        actionTaken: "Existing",
        differenceMade: "Existing",
        outcomeDirection: "Improved",
        impactAreas: [],
        status: "Completed",
      },
      {
        seedKey: null,
        clientName: "  pattie bennett ",
        identifiedDate: "2026-05-07",
        requestIdentified: "Existing by client+date",
        raisedBy: "Family",
        triggerType: "Family feedback",
        actionTaken: "Existing",
        differenceMade: "Existing",
        outcomeDirection: "Improved",
        impactAreas: [],
        status: "Completed",
      },
    ]);
    await tx.insert(auditsTable).values({
      title: `  ${KLO33_AUDIT_ROWS[0].title.toUpperCase()}  `,
      auditDate: "2026-11-30",
      recordKind: "inspection",
      inspectionType: "internal",
      overallRating: null,
      notes: "Pre-existing note",
    });

    const bamptonRow = {
      ...KLO33_RESPONSIVE_CARE_ROWS[0],
      ref: "RC-BAMPTON-TEST",
      seedKey: "klo33-rc-bampton-test",
      clientName: "Jean Bampton",
      identifiedDate: "2026-12-01",
    };

    const summary = await runKlo33MaintenanceTx(
      tx,
      [...KLO33_RESPONSIVE_CARE_ROWS, bamptonRow],
      KLO33_AUDIT_ROWS,
    );
    assert.equal(summary.insertedResponsiveCare.length, 9);
    assert.deepEqual(summary.skippedResponsiveCare, [
      { ref: "RC-2026-01", reason: "duplicate_seed_key" },
      { ref: "RC-2026-02", reason: "duplicate_client_and_date" },
      { ref: "RC-BAMPTON-TEST", reason: "bampton_excluded" },
    ]);
    assert.equal(summary.insertedAudits.length, 9);
    assert.deepEqual(summary.skippedAudits, [
      { ref: "AUD-2026-01", reason: "duplicate_title" },
    ]);
  });
});
