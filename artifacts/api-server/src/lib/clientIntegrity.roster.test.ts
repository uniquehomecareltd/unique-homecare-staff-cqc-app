import assert from "node:assert/strict";
import test from "node:test";
import {
  buildActiveClientRoster,
  computeMonthlyAuditCoverage,
  type CareClientSummary,
  type MonthlyAuditRowSummary,
  type ProfileShareLink,
  type ProfileSummary,
} from "./clientIntegrity";

function makeProfile(
  id: string,
  name: string,
  opts?: { preferredName?: string | null; status?: string },
): ProfileSummary {
  return {
    id,
    name,
    preferredName: opts?.preferredName ?? null,
    dateOfBirth: "1945-01-01",
    status: opts?.status ?? "reviewed",
  };
}

function makeCareClient(
  id: number,
  name: string,
  opts?: { reference?: string; archivedAt?: Date | string | null },
): CareClientSummary {
  return {
    id,
    reference: opts?.reference ?? `REF-${id}`,
    name,
    archivedAt: opts?.archivedAt ?? null,
  };
}

function makeAudit(
  id: number,
  clientName: string,
  opts?: { status?: string; clientIdentifier?: string | null },
): MonthlyAuditRowSummary {
  const status = opts?.status ?? "completed";
  return {
    id,
    clientName,
    clientIdentifier: opts?.clientIdentifier ?? null,
    month: "2026-12",
    status,
    signedOffAt: status === "completed" ? "2026-12-18T10:00:00.000Z" : null,
    signedOffByName: status === "completed" ? "Manager" : null,
  };
}

test("variant matching: Pat Barton -> Patricia Barton and Tony Woodruff -> Anthony Woodruff", () => {
  const roster = buildActiveClientRoster(
    [
      makeProfile("p-pat", "Patricia Barton"),
      makeProfile("p-tony", "Anthony Woodruff", { preferredName: "Tony" }),
    ],
    [],
    [],
  );

  const cov = computeMonthlyAuditCoverage("2026-12", roster, [
    makeAudit(1, "Pat Barton"),
    makeAudit(2, "Tony Woodruff", { status: "in_progress" }),
  ]);

  assert.equal(cov.activeClientCount, 2);
  assert.equal(cov.auditedCount, 2);
  assert.equal(cov.signedOffCount, 1);
  assert.equal(cov.inProgressCount, 1);
  assert.equal(cov.unmatchedAudits.length, 0);
  assert.equal(cov.signedOff[0].clientName, "Patricia Barton");
  assert.equal(cov.signedOff[0].matchedBy, "variant");
  assert.equal(cov.signedOff[0].matchedAuditName, "Pat Barton");
  assert.equal(cov.inProgress[0].clientName, "Anthony Woodruff");
  assert.equal(cov.inProgress[0].matchedBy, "variant");
});

test("variant matching: omitted middle name or middle initial matches full middle name", () => {
  const roster = buildActiveClientRoster([makeProfile("p-ch", "Christine Margaret Hornby")], [], []);

  const covNoMiddle = computeMonthlyAuditCoverage("2026-12", roster, [makeAudit(1, "Christine Hornby")]);
  assert.equal(covNoMiddle.auditedCount, 1);
  assert.equal(covNoMiddle.signedOff[0].matchedBy, "variant");
  assert.equal(covNoMiddle.unmatchedAudits.length, 0);

  const covInitial = computeMonthlyAuditCoverage("2026-12", roster, [makeAudit(2, "Christine M Hornby")]);
  assert.equal(covInitial.auditedCount, 1);
  assert.equal(covInitial.signedOff[0].matchedBy, "variant");
  assert.equal(covInitial.unmatchedAudits.length, 0);

  // Conflicting middle initial must not match
  const covWrongMiddle = computeMonthlyAuditCoverage("2026-12", roster, [makeAudit(3, "Christine A Hornby")]);
  assert.equal(covWrongMiddle.auditedCount, 0);
  assert.equal(covWrongMiddle.unmatchedAudits.length, 1);
});

test("variant matching: 4+ token names (Laurie Smith ACCESS TO WORK) stay separate from Laurie Smith", () => {
  const roster = buildActiveClientRoster([makeProfile("p-ls", "Laurie Smith")], [], []);

  // Even when Laurie Smith has no exact audit, Laurie Smith ACCESS TO WORK must NOT match her
  const covOnlyAtw = computeMonthlyAuditCoverage("2026-12", roster, [makeAudit(1, "Laurie Smith ACCESS TO WORK")]);
  assert.equal(covOnlyAtw.auditedCount, 0);
  assert.deepEqual(
    covOnlyAtw.unmatchedAudits.map((a) => a.clientName),
    ["Laurie Smith ACCESS TO WORK"],
  );

  // With both audits present, Laurie Smith matches exact and ACCESS TO WORK remains unmatched
  const covBoth = computeMonthlyAuditCoverage("2026-12", roster, [
    makeAudit(1, "Laurie Smith"),
    makeAudit(2, "Laurie Smith ACCESS TO WORK"),
  ]);
  assert.equal(covBoth.auditedCount, 1);
  assert.equal(covBoth.signedOff[0].matchedBy, "exact");
  assert.deepEqual(
    covBoth.unmatchedAudits.map((a) => a.clientName),
    ["Laurie Smith ACCESS TO WORK"],
  );
});

test("variant matching: joint/household names only match exact, never via variants", () => {
  const roster = buildActiveClientRoster(
    [],
    [
      makeCareClient(1, "Kath and Bob Jackson"),
      makeCareClient(2, "Sandra Riley"),
      makeCareClient(3, "Brian Riley"),
      makeCareClient(4, "Sandra and Brian Riley"),
    ],
    [],
  );

  const cov = computeMonthlyAuditCoverage("2026-12", roster, [
    makeAudit(10, "Kath Jackson"),
    makeAudit(11, "Sandra & Brian Riley"),
  ]);

  assert.equal(cov.auditedCount, 0);
  assert.equal(cov.notAuditedCount, 4);
  assert.deepEqual(
    cov.unmatchedAudits.map((a) => a.clientName),
    ["Kath Jackson", "Sandra & Brian Riley"],
  );
});

test("variant matching: ambiguous matches (2 clients -> 1 audit, or 1 client -> 2 audits) stay unmatched", () => {
  // Two active roster clients both match "Patty Jones"
  const rosterTwoClients = buildActiveClientRoster(
    [makeProfile("p-1", "Patricia Jones"), makeProfile("p-2", "Pat Jones")],
    [],
    [],
  );
  const covAmbiguousClient = computeMonthlyAuditCoverage("2026-12", rosterTwoClients, [makeAudit(1, "Patty Jones")]);
  assert.equal(covAmbiguousClient.auditedCount, 0);
  assert.equal(covAmbiguousClient.notAuditedCount, 2);
  assert.equal(covAmbiguousClient.unmatchedAudits.length, 1);

  // Two audits both variant-match one active roster client
  const rosterOneClient = buildActiveClientRoster([makeProfile("p-1", "Patricia Jones")], [], []);
  const covAmbiguousAudit = computeMonthlyAuditCoverage("2026-12", rosterOneClient, [
    makeAudit(1, "Pat Jones"),
    makeAudit(2, "Patty Jones"),
  ]);
  assert.equal(covAmbiguousAudit.auditedCount, 0);
  assert.equal(covAmbiguousAudit.notAuditedCount, 1);
  assert.equal(covAmbiguousAudit.unmatchedAudits.length, 2);
});

test("variant matching: different surnames never match, and margaret does not merge with margot", () => {
  const roster = buildActiveClientRoster(
    [
      makeProfile("p-kw", "Kathleen Winder", { preferredName: "Kath" }),
      makeProfile("p-mc", "Margot Churchill"),
    ],
    [],
    [],
  );

  const cov = computeMonthlyAuditCoverage("2026-12", roster, [
    makeAudit(1, "Kath Jackson"),
    makeAudit(2, "Margaret Churchill"),
  ]);

  assert.equal(cov.auditedCount, 0);
  assert.equal(cov.unmatchedAudits.length, 2);
});

test("archived care clients are excluded from active roster; active profiles linked to them stay profile_only", () => {
  const profiles: ProfileSummary[] = [
    makeProfile("p-active", "Active Linked Person"),
    makeProfile("p-archived", "Archived Profile Person", { status: "archived" }),
  ];
  const careClients: CareClientSummary[] = [
    makeCareClient(1, "Active Linked Person", { archivedAt: "2026-12-20T12:00:00.000Z" }),
    makeCareClient(2, "Archived Care Only Leaver", { archivedAt: "2026-12-20T12:00:00.000Z" }),
    makeCareClient(3, "Archived Profile Person"), // matches archived profile -> still excluded
    makeCareClient(4, "Active Care Only Person"),
  ];
  const shares: ProfileShareLink[] = [{ profileId: "p-active", careClientId: 1 }];

  const roster = buildActiveClientRoster(profiles, careClients, shares);
  assert.equal(roster.length, 2);

  const activeProfileEntry = roster.find((r) => r.profileId === "p-active");
  assert.ok(activeProfileEntry);
  assert.equal(activeProfileEntry.source, "profile_only");
  assert.equal(activeProfileEntry.careClientId, null);
  assert.equal(activeProfileEntry.reference, null);

  assert.ok(roster.some((r) => r.careClientId === 4 && r.source === "care_plan_only"));
  assert.ok(!roster.some((r) => r.name === "Archived Care Only Leaver"));
  assert.ok(!roster.some((r) => r.name === "Archived Profile Person"));
});

test("realistic December 2026 fixture: 34->32 active, 25->27 audited, only Laurie Smith ACCESS TO WORK unmatched", () => {
  const profiles: ProfileSummary[] = [
    makeProfile("p-01", "Anthony Woodruff", { preferredName: "Tony" }),
    makeProfile("p-02", "Christine Margaret Hornby"),
    makeProfile("p-03", "Dorothy Smith"),
    makeProfile("p-04", "Graham Holland"),
    makeProfile("p-05", "Harold Corless"),
    makeProfile("p-06", "Janet Carr"),
    makeProfile("p-07", "Jean Bampton"),
    makeProfile("p-08", "Jean Rawstron"),
    makeProfile("p-09", "Johnathan Thompson"),
    makeProfile("p-10", "Julie-Ann Mausolf"),
    makeProfile("p-11", "June Cross"),
    makeProfile("p-12", "Kath Jackson"),
    makeProfile("p-13", "Kathleen Pogson"),
    makeProfile("p-14", "Kathleen Winder", { preferredName: "Kath" }),
    makeProfile("p-15", "Laurie Smith"),
    makeProfile("p-16", "Lesley Davies"),
    makeProfile("p-17", "Margaret Dunn"),
    makeProfile("p-18", "Margaret Scott"),
    makeProfile("p-19", "Margot Churchill"),
    makeProfile("p-20", "Marjorie Hughes"),
    makeProfile("p-21", "Mark Jolly"),
    makeProfile("p-22", "Patricia Barton"),
    makeProfile("p-23", "Pattie Bennett"),
    makeProfile("p-24", "Paul O'Sullivan"),
    makeProfile("p-25", "Peggie Duerden"),
    makeProfile("p-26", "Ray Rogers"),
    makeProfile("p-27", "Sandra & Brian Riley"),
    makeProfile("p-28", "Sandra Fenwick"),
  ];

  const baseCareClients: CareClientSummary[] = [
    makeCareClient(9, "Jean Bampton", { reference: "JB" }),
    makeCareClient(20, "Kath and Bob Jackson", { reference: "KBJ" }),
    makeCareClient(23, "Brian Riley", { reference: "BR" }),
    makeCareClient(24, "Sandra Riley", { reference: "SR" }),
    makeCareClient(33, "Sandra and Brian Riley", { reference: "SBR" }),
    makeCareClient(8, "Egidijus Jegorenkovas", { reference: "EJ" }),
    makeCareClient(25, "Stephanie Bell", { reference: "SB" }),
  ];

  const shares: ProfileShareLink[] = [{ profileId: "p-07", careClientId: 9 }];

  const decemberAuditNames = [
    "Anthony Woodruff",
    "Christine M Hornby",
    "Dorothy Smith",
    "Graham Holland",
    "Harold Corless",
    "Janet Carr",
    "Jean Rawstron",
    "Johnathan Thompson",
    "Julie-Ann Mausolf",
    "June Cross",
    "Kath Jackson",
    "Kathleen Pogson",
    "Kathleen Winder",
    "Laurie Smith",
    "Laurie Smith ACCESS TO WORK",
    "Lesley Davies",
    "Margaret Dunn",
    "Margaret Scott",
    "Margot Churchill",
    "Marjorie Hughes",
    "Mark Jolly",
    "Pat Barton",
    "Pattie Bennett",
    "Paul O'Sullivan",
    "Peggie Duerden",
    "Ray Rogers",
    "Sandra & Brian Riley",
    "Sandra Fenwick",
  ];
  const audits = decemberAuditNames.map((name, i) => makeAudit(100 + i, name));

  // Before archiving Egidijus & Stephanie: 34 active clients (and 25 exact matches before Pass 2)
  const rosterBefore = buildActiveClientRoster(profiles, baseCareClients, shares);
  assert.equal(rosterBefore.length, 34);
  const covBeforeArchiving = computeMonthlyAuditCoverage("2026-12", rosterBefore, audits);
  const exactOnlyCount = covBeforeArchiving.signedOff.filter((e) => e.matchedBy === "exact").length;
  assert.equal(exactOnlyCount, 25);

  // After archiving Egidijus Jegorenkovas & Stephanie Bell:
  const careClientsAfter = baseCareClients.map((c) =>
    c.id === 8 || c.id === 25 ? { ...c, archivedAt: "2026-12-21T09:00:00.000Z" } : c,
  );
  const rosterAfter = buildActiveClientRoster(profiles, careClientsAfter, shares);
  const covAfter = computeMonthlyAuditCoverage("2026-12", rosterAfter, audits);

  assert.equal(covAfter.activeClientCount, 32);
  assert.equal(covAfter.auditedCount, 27);
  assert.equal(covAfter.notAuditedCount, 5);
  assert.deepEqual(
    covAfter.unmatchedAudits.map((a) => a.clientName),
    ["Laurie Smith ACCESS TO WORK"],
  );
  assert.deepEqual(
    covAfter.notAudited.map((c) => c.clientName),
    ["Brian Riley", "Jean Bampton", "Kath and Bob Jackson", "Sandra and Brian Riley", "Sandra Riley"],
  );
});
