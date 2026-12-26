import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";
import express from "express";
import { eq, inArray } from "drizzle-orm";
import {
  db,
  actionsTable,
  clientProfilesTable,
  clientsTable,
  evidenceTable,
  kloesTable,
  managerDataReviewsTable,
  monthlyAuditsTable,
  responsiveCareTable,
  usersTable,
  visitSpotChecksTable,
} from "@workspace/db";
import router from "./index";
import { migrateManagerDataReviews } from "../lib/managerDataReviewMigration";
import { serviceSnapshot } from "../lib/serviceReview";
import {
  buildActiveClientRoster,
  computeMonthlyAuditCoverage,
  escapeCsvCell,
  findPossibleDuplicatesForInput,
  groupPossibleDuplicateClients,
  normalizeClientName,
} from "../lib/clientIntegrity";

function serverWithUsers(users: Record<string, Express.User>) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    const id = req.header("x-test-user");
    if (id && users[id]) {
      req.user = users[id];
      req.isAuthenticated = (() => true) as unknown as typeof req.isAuthenticated;
    } else {
      req.isAuthenticated = (() => false) as unknown as typeof req.isAuthenticated;
    }
    next();
  });
  app.use("/api", router);
  return app;
}

async function reqJson(baseUrl: string, method: string, path: string, userId?: string, body?: unknown) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      ...(userId ? { "x-test-user": userId } : {}),
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let json: unknown = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  return { status: res.status, text, json, contentType: res.headers.get("content-type") ?? "" };
}

test("clientIntegrity unit tests: duplicate detection, roster reconciliation, coverage, CSV escaping", () => {
  assert.equal(normalizeClientName("  Margaret-Ann,  O'Connor! "), "margaret ann o connor");

  // Formula-injection neutralisation & RFC-4180 escaping
  assert.equal(escapeCsvCell("=CMD|' /C calc'!A0"), "'=CMD|' /C calc'!A0");
  assert.equal(escapeCsvCell("+1+1"), "'+1+1");
  assert.equal(escapeCsvCell("-2+3"), "'-2+3");
  assert.equal(escapeCsvCell("@SUM(A1:A2)"), "'@SUM(A1:A2)");
  assert.equal(escapeCsvCell('Hello, "World"'), '"Hello, ""World"""');

  const profiles = [
    { id: "p-1", name: "Eleanor Rigby", preferredName: "Ellie", dateOfBirth: "1942-05-10", status: "reviewed" },
    { id: "p-2", name: "Arthur Pendelton", preferredName: null, dateOfBirth: "1938-11-02", status: "archived" },
    { id: "p-3", name: "Eleanor  Rigby!", preferredName: null, dateOfBirth: "1942-05-10", status: "draft" },
  ];
  const careClients = [
    { id: 10, reference: "REF-10", name: "Eleanor Rigby" },
    { id: 11, reference: "REF-11", name: "Arthur Pendelton" }, // matches archived profile -> excluded from active roster
    { id: 12, reference: "REF-12", name: "Stanley Holloway" }, // care-plan-only active client
  ];
  const shares = [{ profileId: "p-1", careClientId: 10 }];

  // Duplicate check finds matching name & DOB
  const dupes = findPossibleDuplicatesForInput(
    { name: "ellie", dateOfBirth: "1942-05-10" },
    profiles,
    careClients,
  );
  assert.ok(dupes.some((d) => d.kind === "client_profile" && d.id === "p-1"));

  // Grouping ignores intentional share link p-1 <-> 10, but groups p-1 & p-3
  const groups = groupPossibleDuplicateClients(profiles, careClients, shares);
  assert.equal(groups.length, 1);
  assert.ok(groups[0].records.some((r) => r.kind === "client_profile" && r.id === "p-1"));
  assert.ok(groups[0].records.some((r) => r.kind === "client_profile" && r.id === "p-3"));

  // Roster excludes archived p-2 and unlinked care_client 11 matching archived p-2
  const roster = buildActiveClientRoster(profiles, careClients, shares);
  assert.equal(roster.length, 3); // p-1 (linked to 10), p-3, care:12
  assert.ok(!roster.some((r) => r.name.includes("Arthur")));

  const cov = computeMonthlyAuditCoverage("2026-12", roster, [
    { id: 101, clientName: "Eleanor Rigby", clientIdentifier: "REF-10", month: "2026-12", status: "completed", signedOffAt: "2026-12-10T10:00:00Z", signedOffByName: "Manager" },
    { id: 102, clientName: "Stanley Holloway", clientIdentifier: null, month: "2026-12", status: "in_progress", signedOffAt: null, signedOffByName: null },
  ]);
  assert.equal(cov.activeClientCount, 3);
  assert.equal(cov.auditedCount, 2);
  assert.equal(cov.signedOffCount, 1);
  assert.equal(cov.inProgressCount, 1);
  assert.equal(cov.notAuditedCount, 1);
});

test("Part 2 end-to-end: manager-only routes, DOB/visit-date validation, misfiled HR flag, roster, and exports", async () => {
  await migrateManagerDataReviews();
  const suffix = `p2-${Date.now()}`;
  const adminId = `admin-${suffix}`;
  const mentorId = `mentor-${suffix}`;
  const createdProfileIds: string[] = [];
  const createdCareClientIds: number[] = [];
  const createdSpotCheckIds: number[] = [];
  const createdResponsiveIds: number[] = [];
  const createdActionIds: number[] = [];
  const createdEvidenceIds: number[] = [];
  const createdAuditIds: number[] = [];

  const adminUser: Express.User = {
    id: adminId,
    email: `${adminId}@example.test`,
    role: "admin",
    firstName: "Test",
    lastName: "Manager",
    profileImageUrl: null,
    isVisitMentor: false,
  };
  const mentorUser: Express.User = {
    id: mentorId,
    email: `${mentorId}@example.test`,
    role: "staff",
    firstName: "Test",
    lastName: "Mentor",
    profileImageUrl: null,
    isVisitMentor: true,
  };

  await db.insert(usersTable).values([
    { id: adminId, email: adminUser.email, firstName: "Test", lastName: "Manager", role: "admin", isVisitMentor: false },
    { id: mentorId, email: mentorUser.email, firstName: "Test", lastName: "Mentor", role: "staff", isVisitMentor: true },
  ]);

  const [kloe] = await db.select().from(kloesTable).limit(1);
  assert.ok(kloe, "Expected seeded KLOE");

  const app = serverWithUsers({ [adminId]: adminUser, [mentorId]: mentorUser });
  const srv = http.createServer(app);
  await new Promise<void>((resolve) => srv.listen(0, "127.0.0.1", resolve));
  const addr = srv.address();
  assert.ok(addr && typeof addr === "object");
  const baseUrl = `http://127.0.0.1:${addr.port}/api`;

  try {
    // 1. Manager-only lockdown on all new routes (401 unauth, 403 non-admin)
    for (const [method, path, body] of [
      ["GET", "/manager-tools/missing-information", undefined],
      ["GET", "/manager-tools/monthly-audit-roster?month=2026-12", undefined],
      ["GET", "/manager-tools/inspector-pack", undefined],
      ["GET", "/manager-tools/inspector-pack.csv", undefined],
      ["GET", "/manager-tools/monthly-audit-template.csv", undefined],
      ["POST", "/manager-tools/check-duplicate-client", { name: "Test" }],
    ] as const) {
      assert.equal((await reqJson(baseUrl, method, path, undefined, body)).status, 401, `${method} ${path} unauth`);
      assert.equal((await reqJson(baseUrl, method, path, mentorId, body)).status, 403, `${method} ${path} staff`);
    }

    // 2. Client Profile: draft without DOB allowed; Reviewed without DOB returns 400; with DOB returns 200
    const draftProf = await reqJson(baseUrl, "POST", "/client-profiles", adminId, {
      name: `Clara Test ${suffix}`,
      dateOfBirth: null,
      status: "draft",
    });
    assert.equal(draftProf.status, 201);
    const prof = draftProf.json as { id: string; version: number };
    createdProfileIds.push(prof.id);

    const markReviewedNoDob = await reqJson(baseUrl, "PATCH", `/client-profiles/${prof.id}`, adminId, {
      version: prof.version,
      status: "reviewed",
    });
    assert.equal(markReviewedNoDob.status, 400);
    assert.equal(
      (markReviewedNoDob.json as { error: string }).error,
      "Date of birth is required before this profile can be marked Reviewed.",
    );

    const markReviewedWithDob = await reqJson(baseUrl, "PATCH", `/client-profiles/${prof.id}`, adminId, {
      version: prof.version,
      dateOfBirth: "1945-06-15",
      status: "reviewed",
    });
    assert.equal(markReviewedWithDob.status, 200);
    const reviewedProf = markReviewedWithDob.json as { version: number };

    // Clearing DOB on an already-reviewed profile is also rejected
    const clearDob = await reqJson(baseUrl, "PATCH", `/client-profiles/${prof.id}`, adminId, {
      version: reviewedProf.version,
      dateOfBirth: null,
    });
    assert.equal(clearDob.status, 400);

    // 3. Duplicate check flags our newly created profile
    const dupRes = await reqJson(baseUrl, "POST", "/manager-tools/check-duplicate-client", adminId, {
      name: `  clara  test ${suffix}! `,
    });
    assert.equal(dupRes.status, 200);
    const dupMatches = (dupRes.json as { matches: Array<{ id: string | number }> }).matches;
    assert.ok(dupMatches.some((m) => m.id === prof.id));

    // 4. Visit Spot Check: mentor can save draft without visitDate, but cannot submit without visitDate
    const spotDraft = await reqJson(baseUrl, "POST", "/visit-spot-checks", mentorId, {
      staffObserved: "Carer A",
      clientIdentifier: "C-1",
      visitDate: null,
    });
    assert.equal(spotDraft.status, 201);
    const spotId = (spotDraft.json as { id: number }).id;
    createdSpotCheckIds.push(spotId);

    const submitNoDate = await reqJson(baseUrl, "POST", `/visit-spot-checks/${spotId}/submit`, mentorId);
    assert.equal(submitNoDate.status, 400);
    assert.equal(
      (submitNoDate.json as { error: string }).error,
      "Visit date is required before this spot check can be submitted or reviewed.",
    );

    const addDate = await reqJson(baseUrl, "PATCH", `/visit-spot-checks/${spotId}`, mentorId, {
      visitDate: "2026-12-15",
    });
    assert.equal(addDate.status, 200);
    assert.equal((await reqJson(baseUrl, "POST", `/visit-spot-checks/${spotId}/submit`, mentorId)).status, 200);
    assert.equal((await reqJson(baseUrl, "POST", `/visit-spot-checks/${spotId}/review`, adminId, { reviewNotes: "Checked" })).status, 200);

    // 5. Responsive Care: misfiled_hr flag hides from active list & AI review, keeps source intact, and can be unflagged
    const [rcRow] = await db.insert(responsiveCareTable).values({
      clientName: `Staff Supervision Note ${suffix}`,
      identifiedDate: "2026-12-01",
      raisedBy: "Staff",
      triggerType: "Other",
      requestIdentified: "Staff supervision discussion",
      actionTaken: "Discussed in 1:1",
      differenceMade: "Recorded",
      outcomeDirection: "Improved",
      status: "Completed",
    }).returning();
    createdResponsiveIds.push(rcRow.id);

    const flagRes = await reqJson(baseUrl, "POST", `/data-review/responsive_care/${rcRow.id}/decision`, adminId, {
      decision: "misfiled_hr",
      note: "Belongs in staff supervision/HR",
    });
    assert.equal(flagRes.status, 200);

    const activeRc = await reqJson(baseUrl, "GET", "/responsive-care", adminId);
    assert.ok(!(activeRc.json as Array<{ id: number }>).some((r) => r.id === rcRow.id), "Flagged record hidden from active list");

    const allRc = await reqJson(baseUrl, "GET", "/responsive-care?includeArchived=true", adminId);
    const foundRc = (allRc.json as Array<{ id: number; misfiledHr: boolean; misfiledNote: string | null }>).find((r) => r.id === rcRow.id);
    assert.ok(foundRc && foundRc.misfiledHr === true && foundRc.misfiledNote === "Belongs in staff supervision/HR");

    const snapFlagged = await serviceSnapshot(db);
    assert.ok(!snapFlagged.inventory.some((e) => e.ref === `responsive:${rcRow.id}`), "Misfiled HR record excluded from AI review");

    // Unflag restores it to active list & AI review
    assert.equal((await reqJson(baseUrl, "POST", `/data-review/responsive_care/${rcRow.id}/decision`, adminId, { decision: "restore" })).status, 200);
    const snapRestored = await serviceSnapshot(db);
    assert.ok(snapRestored.inventory.some((e) => e.ref === `responsive:${rcRow.id}`), "Unflagged record included in AI review");

    // 6. Inspector Pack CSV excludes archived items & escapes formula injection; Monthly Audit template CSV works
    const [formulaAction] = await db.insert(actionsTable).values({
      kloeId: kloe.id,
      title: `=HYPERLINK("http://evil") ${suffix}`,
      description: "Active formula test",
      priority: "Low",
      status: "Open",
      assignee: "Test Manager",
    }).returning();
    createdActionIds.push(formulaAction.id);

    const [archivedEvidence] = await db.insert(evidenceTable).values({
      kloeId: kloe.id,
      title: `Archived Evidence ${suffix}`,
      evidenceType: "Document",
      description: "Should not appear in inspector pack",
    }).returning();
    createdEvidenceIds.push(archivedEvidence.id);
    await reqJson(baseUrl, "POST", `/data-review/evidence/${archivedEvidence.id}/decision`, adminId, { decision: "archived" });

    const packCsv = await reqJson(baseUrl, "GET", "/manager-tools/inspector-pack.csv", adminId);
    assert.equal(packCsv.status, 200);
    assert.ok(packCsv.text.includes("Unique Homecare Services Ltd"));
    assert.ok(packCsv.text.includes(`'=HYPERLINK`), "Formula injection neutralised");
    assert.ok(!packCsv.text.includes(`Archived Evidence ${suffix}`), "Archived evidence excluded from pack");

    const tmplCsv = await reqJson(baseUrl, "GET", "/manager-tools/monthly-audit-template.csv", adminId);
    assert.equal(tmplCsv.status, 200);
    assert.ok(tmplCsv.text.includes("Unique Homecare Services Ltd"));
    assert.ok(tmplCsv.text.includes("Care Logs"));
    assert.ok(tmplCsv.text.includes("Medication Records"));

    // 7. Missing information & Monthly Audit Roster endpoints succeed cleanly
    const missingRes = await reqJson(baseUrl, "GET", "/manager-tools/missing-information", adminId);
    assert.equal(missingRes.status, 200);
    const missingBody = missingRes.json as { counts: Record<string, number>; activeRosterCount: number };
    assert.ok(typeof missingBody.activeRosterCount === "number" && missingBody.activeRosterCount >= 1);

    const rosterRes = await reqJson(baseUrl, "GET", "/manager-tools/monthly-audit-roster?month=2026-12", adminId);
    assert.equal(rosterRes.status, 200);
    const rosterBody = rosterRes.json as { activeClientCount: number; signedOff: unknown[]; notAudited: unknown[] };
    assert.ok(rosterBody.activeClientCount >= 1);
  } finally {
    await new Promise<void>((resolve) => srv.close(() => resolve()));
    await db.delete(managerDataReviewsTable).where(eq(managerDataReviewsTable.decidedById, adminId));
    if (createdActionIds.length) await db.delete(actionsTable).where(inArray(actionsTable.id, createdActionIds));
    if (createdEvidenceIds.length) await db.delete(evidenceTable).where(inArray(evidenceTable.id, createdEvidenceIds));
    if (createdResponsiveIds.length) await db.delete(responsiveCareTable).where(inArray(responsiveCareTable.id, createdResponsiveIds));
    if (createdSpotCheckIds.length) await db.delete(visitSpotChecksTable).where(inArray(visitSpotChecksTable.id, createdSpotCheckIds));
    if (createdAuditIds.length) await db.delete(monthlyAuditsTable).where(inArray(monthlyAuditsTable.id, createdAuditIds));
    if (createdProfileIds.length) await db.delete(clientProfilesTable).where(inArray(clientProfilesTable.id, createdProfileIds));
    if (createdCareClientIds.length) await db.delete(clientsTable).where(inArray(clientsTable.id, createdCareClientIds));
    await db.delete(usersTable).where(inArray(usersTable.id, [adminId, mentorId]));
  }
});
