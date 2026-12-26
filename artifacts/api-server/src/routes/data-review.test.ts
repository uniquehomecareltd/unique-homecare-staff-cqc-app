import assert from "node:assert/strict";
import test, { mock } from "node:test";
import { sql } from "drizzle-orm";
import {
  db,
  actionsTable,
  auditsTable,
  domainsTable,
  evidenceTable,
  kloesTable,
  responsiveCareTable,
  usersTable,
} from "@workspace/db";
import { close, listen, request } from "../test/authenticated-request";
import { migrateManagerDataReviews } from "../lib/managerDataReviewMigration";
import {
  flagActionReasons,
  flagAuditReasons,
  flagEvidenceReasons,
  flagResponsiveCareReasons,
} from "../lib/dataReview";
import { serviceSnapshot } from "../lib/serviceReview";

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

async function withIsolatedTables(work: (ctx: {
  tx: Transaction;
  server: Awaited<ReturnType<typeof listen>>;
}) => Promise<void>) {
  const existingTables = [
    "users", "domains", "kloes", "kloe_questions", "questionnaires", "questionnaire_answers",
    "questionnaire_evidence_files", "evidence", "actions", "improvements", "documents",
    "client_source_documents", "feedback_records", "feedback_actions", "monthly_audits",
    "monthly_audit_checks", "monthly_audit_actions", "visit_spot_checks", "visit_spot_check_actions",
    "family_surveys", "responsive_care", "responsive_care_evidence_links", "care_clients",
    "care_client_plans", "clients", "client_profile_shares", "audits", "audit_findings",
    "staff_surveys", "staff_survey_answers",
  ];
  await db.transaction(async (tx) => {
    for (const table of existingTables) {
      await tx.execute(sql.raw(`CREATE TEMP TABLE "${table}" (LIKE public."${table}" INCLUDING DEFAULTS) ON COMMIT DROP`));
    }
    await tx.execute(sql`SET LOCAL search_path TO pg_temp`);
    await migrateManagerDataReviews(tx);

    await tx.insert(usersTable).values([
      { id: "mgr-1", firstName: "Michelle", lastName: "Thompson", role: "admin" },
      { id: "staff-1", firstName: "Sarah", lastName: "Carer", role: "staff" },
    ]);
    await tx.insert(domainsTable).values({ id: 1, name: "Safe", description: "Synthetic domain" });
    await tx.insert(kloesTable).values({ id: 1, domainId: 1, code: "S1", question: "Synthetic KLOE" });

    // Seed flagged + non-flagged records across all 4 types
    await tx.insert(actionsTable).values([
      { id: 10, kloeId: 1, title: "Follow up", description: "Routine task", priority: "Medium", status: "Not Started", assignee: "  Jane Smith  " },
      { id: 11, kloeId: 1, title: "Sample checklist item", description: null, priority: "Low", status: "In Progress", assignee: "Michelle Thompson" },
      { id: 12, kloeId: 1, title: "Genuine care audit task", description: "Real action", priority: "High", status: "Not Started", assignee: "Michelle Thompson" },
    ]);
    await tx.insert(evidenceTable).values([
      { id: 20, kloeId: 1, title: "Seeded policy", description: "Initial seed", evidenceType: "Policy", createdAt: new Date("2026-06-08T10:00:00Z") },
      { id: 21, kloeId: 1, title: "Real July policy", description: "Real", evidenceType: "Policy", createdAt: new Date("2026-07-15T10:00:00Z") },
    ]);
    await tx.insert(auditsTable).values([
      { id: 30, title: "Legacy 2025 Audit", auditDate: "2025-11-12", overallRating: "Good" },
      { id: 31, title: "2026 Internal Audit", auditDate: "2026-09-01", overallRating: "Good" },
    ]);
    await tx.insert(responsiveCareTable).values([
      {
        id: 40,
        seedKey: "responsive-tony-earlier-visits",
        clientName: "Tony",
        requestIdentified: "Earlier visits requested",
        raisedBy: "Family",
        triggerType: "Client request",
        actionTaken: "Adjusted schedule",
        differenceMade: "Better routine",
        impactAreas: ["Choice"],
        status: "Completed",
        outcomeDirection: "Improved",
      },
      {
        id: 41,
        seedKey: null,
        clientName: "Real Client",
        requestIdentified: "Real change",
        raisedBy: "Staff",
        triggerType: "Deterioration",
        actionTaken: "Increased visits",
        differenceMade: "Safer at home",
        impactAreas: ["Safety"],
        status: "Open",
        outcomeDirection: "Improved",
      },
    ]);

    let txQueue = Promise.resolve();
    const mocks = [
      mock.method(db, "select", tx.select.bind(tx)),
      mock.method(db, "insert", tx.insert.bind(tx)),
      mock.method(db, "update", tx.update.bind(tx)),
      mock.method(db, "delete", tx.delete.bind(tx)),
      mock.method(db, "transaction", (async (fn: (t: Transaction) => Promise<unknown>) => {
        const result = txQueue.then(() => fn(tx));
        txQueue = result.then(() => undefined, () => undefined);
        return result;
      }) as typeof db.transaction),
    ];
    const server = await listen();
    try {
      await work({ tx, server });
    } finally {
      await close(server);
      mocks.reverse().forEach((m) => m.mock.restore());
    }
  });
}

test("data-review heuristics flag exact suspected demo/seed items", () => {
  assert.equal(flagActionReasons({ assignee: "Jane Smith", title: "X", description: null }).length, 1);
  assert.deepEqual(
    flagActionReasons({ assignee: "Jane Smith (Registered Manager)", title: "X", description: null }),
    ['Assignee is "Jane Smith (Registered Manager)"'],
  );
  assert.deepEqual(
    flagActionReasons({ assignee: "  JANE   SMITH (Deputy) ", title: "X", description: null }),
    ['Assignee is "JANE   SMITH (Deputy)"'],
  );
  assert.equal(flagActionReasons({ assignee: " care   coordinator ", title: "X", description: null }).length, 1);
  assert.deepEqual(
    flagActionReasons({ assignee: "Care Coordinator (Office)", title: "X", description: null }),
    ['Assignee is "Care Coordinator (Office)"'],
  );
  assert.equal(flagActionReasons({ assignee: "Michelle", title: "Demo task", description: null }).length, 1);
  assert.equal(flagActionReasons({ assignee: "Michelle", title: "Real", description: "An example note" }).length, 1);
  assert.equal(flagActionReasons({ assignee: "Michelle", title: "Real", description: "Normal care" }).length, 0);

  assert.equal(flagEvidenceReasons({ createdAt: new Date("2026-06-08T08:15:00Z") }).length, 1);
  assert.equal(flagEvidenceReasons({ createdAt: new Date("2026-06-09T08:15:00Z") }).length, 0);

  assert.equal(flagAuditReasons({ auditDate: "2025-03-01" }).length, 1);
  assert.equal(flagAuditReasons({ auditDate: "2026-03-01" }).length, 0);

  assert.equal(flagResponsiveCareReasons({ seedKey: "responsive-tony-earlier-visits" }).length, 1);
  assert.equal(flagResponsiveCareReasons({ seedKey: null }).length, 0);
});

test("data-review enforces manager-only access, supports confirm/archive/restore, and updates lists and AI review", async () => {
  await withIsolatedTables(async ({ tx, server }) => {
    // 1. Access control
    assert.equal((await request(server, "GET", "/data-review", "none")).status, 401);
    assert.equal((await request(server, "GET", "/data-review", "staff", undefined, "staff-1")).status, 403);
    assert.equal(
      (await request(server, "POST", "/data-review/action/10/decision", "staff", { decision: "archived" }, "staff-1")).status,
      403,
    );

    // 2. Listing flagged items (actions 10 & 11, evidence 20, audit 30, responsive_care 40)
    const listRes = await request(server, "GET", "/data-review", "admin", undefined, "mgr-1");
    assert.equal(listRes.status, 200);
    const listBody = listRes.body as { items: Array<{ recordType: string; recordId: number; decision: string | null }>; counts: { total: number; pending: number } };
    assert.equal(listBody.counts.total, 5);
    assert.equal(listBody.counts.pending, 5);
    const keys = new Set(listBody.items.map((i) => `${i.recordType}:${i.recordId}`));
    assert.deepEqual(keys, new Set(["action:10", "action:11", "evidence:20", "audit:30", "responsive_care:40"]));

    // Before confirmation, AI review excludes seed row responsive:40 and includes real responsive:41, evidence:20, action:10, audit-log:30
    const snapBefore = await serviceSnapshot(tx);
    const refsBefore = new Set(snapBefore.inventory.map((e) => e.ref));
    assert.equal(refsBefore.has("responsive:40"), false, "Unconfirmed seed row must be excluded from AI review");
    assert.equal(refsBefore.has("responsive:41"), true);
    assert.equal(refsBefore.has("evidence:20"), true);
    assert.equal(refsBefore.has("action:10"), true);
    assert.equal(refsBefore.has("audit-log:30"), true);

    // 3. Confirm responsive_care:40 as real — underlying seed_key remains untouched, AI review now includes it!
    const confirmRes = await request(
      server,
      "POST",
      "/data-review/responsive_care/40/decision",
      "admin",
      { decision: "confirmed_real", note: "Verified real client Tony" },
      "mgr-1",
    );
    assert.equal(confirmRes.status, 200);
    const [rawRc] = await tx.select().from(responsiveCareTable).where(sql`id = 40`);
    assert.equal(rawRc.seedKey, "responsive-tony-earlier-visits", "Source record must not be modified");

    // 4. Archive action:10, evidence:20, and audit:30 — excluded from default lists, dashboard, and AI review, visible with includeArchived=true
    assert.equal(
      (await request(server, "POST", "/data-review/action/10/decision", "admin", { decision: "archived" }, "mgr-1")).status,
      200,
    );
    assert.equal(
      (await request(server, "POST", "/data-review/evidence/20/decision", "admin", { decision: "archived" }, "mgr-1")).status,
      200,
    );
    assert.equal(
      (await request(server, "POST", "/data-review/audit/30/decision", "admin", { decision: "archived" }, "mgr-1")).status,
      200,
    );

    const actionsDefault = (await request(server, "GET", "/actions", "admin", undefined, "mgr-1")).body as Array<{ id: number }>;
    assert.equal(actionsDefault.some((a) => a.id === 10), false, "Archived action hidden by default");
    const actionsAll = (await request(server, "GET", "/actions?includeArchived=true", "admin", undefined, "mgr-1")).body as Array<{ id: number; archived?: boolean }>;
    assert.equal(actionsAll.find((a) => a.id === 10)?.archived, true, "Archived action visible with includeArchived=true");

    const evDefault = (await request(server, "GET", "/evidence", "admin", undefined, "mgr-1")).body as Array<{ id: number }>;
    assert.equal(evDefault.some((e) => e.id === 20), false);
    const evAll = (await request(server, "GET", "/evidence?includeArchived=true", "admin", undefined, "mgr-1")).body as Array<{ id: number; archived?: boolean }>;
    assert.equal(evAll.find((e) => e.id === 20)?.archived, true);

    const audDefault = (await request(server, "GET", "/audits", "admin", undefined, "mgr-1")).body as Array<{ id: number }>;
    assert.equal(audDefault.some((a) => a.id === 30), false);
    const audAll = (await request(server, "GET", "/audits?includeArchived=true", "admin", undefined, "mgr-1")).body as Array<{ id: number; archived?: boolean }>;
    assert.equal(audAll.find((a) => a.id === 30)?.archived, true);

    // Dashboard summary excludes archived action:10 (leaving 2 open actions: 11 & 12) and archived audit:30
    const dash = (await request(server, "GET", "/dashboard/summary", "admin", undefined, "mgr-1")).body as {
      openActionsCount: number;
      recentAudits: Array<{ id: number }>;
    };
    assert.equal(dash.openActionsCount, 2);
    assert.equal(dash.recentAudits.some((a) => a.id === 30), false);

    // AI review includes confirmed_real responsive:40 and excludes archived action:10, evidence:20, audit-log:30
    const snapAfter = await serviceSnapshot(tx);
    const refsAfter = new Set(snapAfter.inventory.map((e) => e.ref));
    assert.equal(refsAfter.has("responsive:40"), true, "Confirmed-real seed row must be included in AI review");
    assert.equal(refsAfter.has("action:10"), false, "Archived action must be excluded from AI review");
    assert.equal(refsAfter.has("evidence:20"), false, "Archived evidence must be excluded from AI review");
    assert.equal(refsAfter.has("audit-log:30"), false, "Archived audit must be excluded from AI review");

    // 5. Restore action:10 back to review — reappears in default list and AI review
    const restoreRes = await request(
      server,
      "POST",
      "/data-review/action/10/decision",
      "admin",
      { decision: "restore" },
      "mgr-1",
    );
    assert.equal(restoreRes.status, 200);
    const actionsRestored = (await request(server, "GET", "/actions", "admin", undefined, "mgr-1")).body as Array<{ id: number }>;
    assert.equal(actionsRestored.some((a) => a.id === 10), true, "Restored action reappears in default list");

    // 6. Staff survey supervisorName whitespace normalisation on POST and PATCH
    const createSurvey = await request(
      server,
      "POST",
      "/staff-surveys",
      "admin",
      { staffName: "Sarah Carer", supervisorName: "  Michelle   Thompson  ", surveyType: "supervision" },
      "mgr-1",
    );
    assert.equal(createSurvey.status, 201);
    const createdSurvey = createSurvey.body as { id: number; supervisorName: string };
    assert.equal(createdSurvey.supervisorName, "Michelle Thompson");

    const patchSurvey = await request(
      server,
      "PATCH",
      `/staff-surveys/${createdSurvey.id}`,
      "admin",
      { supervisorName: "  Ann\t  Goode  " },
      "mgr-1",
    );
    assert.equal(patchSurvey.status, 200);
    assert.equal((patchSurvey.body as { supervisorName: string }).supervisorName, "Ann Goode");
  });
});
