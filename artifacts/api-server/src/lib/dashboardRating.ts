export const CQC_RATINGS = [
  "Outstanding",
  "Good",
  "Requires Improvement",
  "Inadequate",
] as const;

export type CqcRating = (typeof CQC_RATINGS)[number];

type RatingKloe = {
  id: number;
  code: string;
  domainId: number;
  rating: string | null;
};

type RatingDomain = {
  id: number;
  name: string;
  description: string;
  rating: string | null;
  createdAt?: Date;
  updatedAt?: Date;
};

type RatingEvidence = {
  kloeId: number;
};

type RatingAction = {
  kloeId: number;
  status: string;
};

export type ExpectedRatingExplanation = {
  basis: "live_kloe_ratings";
  isComplete: boolean;
  summary: string;
  unratedKloeCodes: string[];
  goodKloeCodes: string[];
  belowGoodKloeCodes: string[];
  evidenceThinKloeCodes: string[];
  openActionCount: number;
  openActionsByKloe: Array<{ kloeCode: string; count: number }>;
  caveat: string;
};

export type DashboardRatingResult = {
  overallRating: CqcRating | null;
  ratedKloes: number;
  outstandingCount: number;
  goodCount: number;
  requiresImprovementCount: number;
  inadequateCount: number;
  openActionsCount: number;
  explanation: ExpectedRatingExplanation;
  domains: Array<RatingDomain & {
    rating: CqcRating | null;
    kloeCount: number;
    redCount: number;
    amberCount: number;
    greenCount: number;
    outstandingCount: number;
    goodCount: number;
    unratedCount: number;
    evidenceThinKloeCount: number;
    openActionCount: number;
  }>;
};

function isCqcRating(value: string | null): value is CqcRating {
  return value != null && (CQC_RATINGS as readonly string[]).includes(value);
}

/**
 * Conservative expected-rating rule: any unrecognized or missing KLOE rating
 * withholds an overall/domain value. Once complete, the lowest KLOE rating is
 * used; an Outstanding result requires every KLOE in that scope to be rated
 * Outstanding. This is a transparent self-assessment roll-up, not a CQC score.
 */
export function rollUpRatings(ratings: Array<string | null>): CqcRating | null {
  if (ratings.length === 0 || !ratings.every(isCqcRating)) return null;
  if (ratings.includes("Inadequate")) return "Inadequate";
  if (ratings.includes("Requires Improvement")) return "Requires Improvement";
  if (ratings.every((rating) => rating === "Outstanding")) return "Outstanding";
  return "Good";
}

export function buildDashboardRating(
  kloes: RatingKloe[],
  domains: RatingDomain[],
  evidence: RatingEvidence[],
  actions: RatingAction[],
): DashboardRatingResult {
  const kloeById = new Map(kloes.map((kloe) => [kloe.id, kloe]));
  const evidenceCounts = new Map<number, number>();
  for (const item of evidence) {
    evidenceCounts.set(item.kloeId, (evidenceCounts.get(item.kloeId) ?? 0) + 1);
  }

  const openActionsById = new Map<number, number>();
  for (const action of actions) {
    if (action.status === "Completed") continue;
    openActionsById.set(action.kloeId, (openActionsById.get(action.kloeId) ?? 0) + 1);
  }

  const sortedKloes = [...kloes].sort((a, b) => a.code.localeCompare(b.code));
  const unratedKloeCodes = sortedKloes
    .filter((kloe) => !isCqcRating(kloe.rating))
    .map((kloe) => kloe.code);
  const goodKloeCodes = sortedKloes
    .filter((kloe) => kloe.rating === "Good")
    .map((kloe) => kloe.code);
  const belowGoodKloeCodes = sortedKloes
    .filter((kloe) => kloe.rating === "Requires Improvement" || kloe.rating === "Inadequate")
    .map((kloe) => kloe.code);
  const evidenceThinKloeCodes = sortedKloes
    .filter((kloe) => (evidenceCounts.get(kloe.id) ?? 0) === 0)
    .map((kloe) => kloe.code);
  const openActionsByKloe = sortedKloes
    .map((kloe) => ({ kloeCode: kloe.code, count: openActionsById.get(kloe.id) ?? 0 }))
    .filter((item) => item.count > 0);

  const overallRating = rollUpRatings(sortedKloes.map((kloe) => kloe.rating));
  const ratedKloes = sortedKloes.filter((kloe) => isCqcRating(kloe.rating)).length;
  const outstandingCount = sortedKloes.filter((kloe) => kloe.rating === "Outstanding").length;
  const goodCount = sortedKloes.filter((kloe) => kloe.rating === "Good").length;
  const requiresImprovementCount = sortedKloes.filter((kloe) => kloe.rating === "Requires Improvement").length;
  const inadequateCount = sortedKloes.filter((kloe) => kloe.rating === "Inadequate").length;
  const openActionsCount = actions.filter((action) => action.status !== "Completed").length;
  const isComplete = sortedKloes.length > 0 && unratedKloeCodes.length === 0;

  let summary: string;
  if (sortedKloes.length === 0) {
    summary = "No KLOEs are available, so an expected self-assessment rating cannot be calculated.";
  } else if (!isComplete) {
    summary = `The expected rating is withheld because ${unratedKloeCodes.length} of ${sortedKloes.length} KLOEs do not have a recognized self-assessed rating.`;
  } else if (overallRating === "Outstanding") {
    summary = `All ${sortedKloes.length} rated KLOEs are self-assessed Outstanding, so the conservative roll-up is Outstanding.`;
  } else if (overallRating === "Good") {
    summary = `The conservative roll-up is Good: ${goodCount} KLOE${goodCount === 1 ? " is" : "s are"} rated Good and ${outstandingCount} are rated Outstanding.`;
  } else if (overallRating === "Requires Improvement") {
    summary = `The conservative roll-up is Requires Improvement because ${requiresImprovementCount} KLOE${requiresImprovementCount === 1 ? " is" : "s are"} rated Requires Improvement.`;
  } else {
    summary = `The conservative roll-up is Inadequate because ${inadequateCount} KLOE${inadequateCount === 1 ? " is" : "s are"} rated Inadequate.`;
  }

  const caveat =
    "This is an expected self-assessment derived from current KLOE ratings, not an official CQC judgement. Open actions and KLOEs without linked evidence are shown as review signals; they do not change the rating calculation.";

  const derivedDomains = domains
    .map((domain) => {
      const domainKloes = sortedKloes.filter((kloe) => kloe.domainId === domain.id);
      const domainRatings = domainKloes.map((kloe) => kloe.rating);
      const domainOutstandingCount = domainKloes.filter((kloe) => kloe.rating === "Outstanding").length;
      const domainGoodCount = domainKloes.filter((kloe) => kloe.rating === "Good").length;
      const domainRiCount = domainKloes.filter((kloe) => kloe.rating === "Requires Improvement").length;
      const domainInadequateCount = domainKloes.filter((kloe) => kloe.rating === "Inadequate").length;
      const domainUnratedCount = domainKloes.filter((kloe) => !isCqcRating(kloe.rating)).length;
      const evidenceThinCount = domainKloes.filter((kloe) => (evidenceCounts.get(kloe.id) ?? 0) === 0).length;
      const openActionCount = domainKloes.reduce((sum, kloe) => sum + (openActionsById.get(kloe.id) ?? 0), 0);

      return {
        ...domain,
        rating: rollUpRatings(domainRatings),
        kloeCount: domainKloes.length,
        redCount: domainInadequateCount,
        amberCount: domainRiCount,
        greenCount: domainOutstandingCount + domainGoodCount,
        outstandingCount: domainOutstandingCount,
        goodCount: domainGoodCount,
        unratedCount: domainUnratedCount,
        evidenceThinKloeCount: evidenceThinCount,
        openActionCount,
      };
    })
    .sort((a, b) => a.id - b.id);

  return {
    overallRating,
    ratedKloes,
    outstandingCount,
    goodCount,
    requiresImprovementCount,
    inadequateCount,
    openActionsCount,
    explanation: {
      basis: "live_kloe_ratings",
      isComplete,
      summary,
      unratedKloeCodes,
      goodKloeCodes,
      belowGoodKloeCodes,
      evidenceThinKloeCodes,
      openActionCount: openActionsCount,
      openActionsByKloe,
      caveat,
    },
    domains: derivedDomains,
  };
}
