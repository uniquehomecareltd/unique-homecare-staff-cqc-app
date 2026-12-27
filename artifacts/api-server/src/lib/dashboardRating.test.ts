import assert from "node:assert/strict";
import test from "node:test";
import { GetDashboardSummaryResponse } from "@workspace/api-zod";
import {
  buildDashboardRating,
  rollUpRatings,
  type CqcRating,
} from "./dashboardRating";

function makeDomains() {
  return [
    { id: 1, name: "Safe", description: "Safe care", rating: null },
    { id: 2, name: "Effective", description: "Effective care", rating: "Inadequate" },
    { id: 3, name: "Caring", description: "Caring care", rating: "Requires Improvement" },
    { id: 4, name: "Responsive", description: "Responsive care", rating: null },
    { id: 5, name: "Well-led", description: "Well-led service", rating: "Good" },
  ];
}

function makeTwentyKloes(
  rating: string | null = "Outstanding",
): Array<{ id: number; code: string; domainId: number; rating: string | null }> {
  return Array.from({ length: 20 }, (_unused, index) => ({
    id: index + 1,
    code: `K${String(index + 1).padStart(2, "0")}`,
    domainId: Math.floor(index / 4) + 1,
    rating,
  }));
}

test("rolls up 20 current KLOE ratings even when domain rating fields are empty or stale", () => {
  const kloes = makeTwentyKloes();
  kloes[2].rating = "Good";
  kloes[7].rating = "Good";
  kloes[16].rating = "Good";

  const result = buildDashboardRating(kloes, makeDomains(), [], []);

  assert.equal(result.overallRating, "Good");
  assert.equal(result.ratedKloes, 20);
  assert.equal(result.goodCount, 3);
  assert.equal(result.outstandingCount, 17);
  assert.deepEqual(result.explanation.goodKloeCodes, ["K03", "K08", "K17"]);
  assert.equal(result.explanation.isComplete, true);
  assert.equal(result.domains[1].rating, "Good");
  assert.equal(result.domains[1].goodCount, 1);
  assert.equal(result.domains[1].outstandingCount, 3);
});

test("requires every KLOE to have a recognized rating before showing an overall value", () => {
  const kloes = makeTwentyKloes();
  kloes[5].rating = null;
  kloes[8].rating = "Unknown";

  const result = buildDashboardRating(kloes, makeDomains(), [], []);

  assert.equal(result.overallRating, null);
  assert.equal(result.ratedKloes, 18);
  assert.deepEqual(result.explanation.unratedKloeCodes, ["K06", "K09"]);
  assert.match(result.explanation.summary, /2 of 20 KLOEs/);
  assert.equal(result.domains[1].rating, null);
  assert.equal(result.domains[1].unratedCount, 1);
});

test("uses the lowest complete KLOE rating and identifies below-Good KLOEs", () => {
  const kloes = makeTwentyKloes("Good");
  kloes[3].rating = "Requires Improvement";
  kloes[11].rating = "Inadequate";

  const result = buildDashboardRating(kloes, makeDomains(), [], []);

  assert.equal(result.overallRating, "Inadequate");
  assert.equal(result.requiresImprovementCount, 1);
  assert.equal(result.inadequateCount, 1);
  assert.deepEqual(result.explanation.belowGoodKloeCodes, ["K04", "K12"]);
  assert.equal(rollUpRatings(["Good", "Outstanding", "Requires Improvement"]), "Requires Improvement");
});

test("reports open actions and KLOEs without evidence without changing the rating", () => {
  const kloes = makeTwentyKloes();
  const result = buildDashboardRating(
    kloes,
    makeDomains(),
    [{ kloeId: 1 }, { kloeId: 2 }, { kloeId: 8 }],
    [
      { kloeId: 3, status: "Not Started" },
      { kloeId: 3, status: "In Progress" },
      { kloeId: 7, status: "Completed" },
    ],
  );

  assert.equal(result.overallRating, "Outstanding");
  assert.equal(result.openActionsCount, 2);
  assert.deepEqual(result.explanation.openActionsByKloe, [{ kloeCode: "K03", count: 2 }]);
  assert.ok(result.explanation.evidenceThinKloeCodes.includes("K03"));
  assert.equal(result.domains[0].evidenceThinKloeCount, 2);
  assert.equal(result.domains[0].openActionCount, 2);
  assert.match(result.explanation.caveat, /do not change the rating calculation/);
});

test("dashboard roll-up fields conform to the generated API response contract", () => {
  const kloes = makeTwentyKloes("Outstanding");
  kloes[4].rating = "Good";
  const result = buildDashboardRating(kloes, makeDomains(), [], []);

  const response = GetDashboardSummaryResponse.safeParse({
    overallRating: result.overallRating,
    expectedRatingExplanation: result.explanation,
    domains: result.domains,
    totalKloes: kloes.length,
    ratedKloes: result.ratedKloes,
    outstandingCount: result.outstandingCount,
    goodCount: result.goodCount,
    requiresImprovementCount: result.requiresImprovementCount,
    inadequateCount: result.inadequateCount,
    openActionsCount: result.openActionsCount,
    overdueActionsCount: 0,
    recentAudits: [],
  });

  assert.equal(response.success, true);
});
