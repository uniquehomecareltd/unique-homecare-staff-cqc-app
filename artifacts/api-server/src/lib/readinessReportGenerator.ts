import { eq } from "drizzle-orm";
import {
  db,
  kloesTable,
  domainsTable,
  evidenceTable,
  actionsTable,
  questionnairesTable,
  questionnaireAnswersTable,
  readinessReportsTable,
} from "@workspace/db";
import { openai } from "@workspace/integrations-openai-ai-server";
import { loadReviewDecisionSets } from "./dataReview";

export interface GeneratedReadinessReport {
  id: number;
  overallRating: string;
  overallSummary: string;
  domainSummaries: { domainName: string; predictedRating: string; summary: string }[];
  keyStrengths: string[];
  priorityImprovements: string[];
  inspectionReadiness: string;
  inspectionReadinessExplanation: string;
  createdAt: string;
}

export class ReadinessReportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ReadinessReportError";
  }
}

export async function generateAndSaveReadinessReport(): Promise<GeneratedReadinessReport> {
  // Fetch all KLOEs with their domain
  const [allKloes, allDomains, decisions] = await Promise.all([
    db.select().from(kloesTable).orderBy(kloesTable.code),
    db.select().from(domainsTable),
    loadReviewDecisionSets(),
  ]);
  const domainMap = Object.fromEntries(allDomains.map((d) => [d.id, d.name]));

  // For each KLOE, gather evidence, actions, and questionnaire summary
  const kloeSummaries = await Promise.all(
    allKloes.map(async (kloe) => {
      const evidence = (
        await db
          .select({ id: evidenceTable.id, title: evidenceTable.title, evidenceType: evidenceTable.evidenceType })
          .from(evidenceTable)
          .where(eq(evidenceTable.kloeId, kloe.id))
      ).filter((e) => !decisions.archived.evidence.has(e.id));
      const kloeActions = (
        await db
          .select({ id: actionsTable.id, title: actionsTable.title, status: actionsTable.status })
          .from(actionsTable)
          .where(eq(actionsTable.kloeId, kloe.id))
      ).filter((a) => !decisions.archived.action.has(a.id));

      const [questionnaire] = await db
        .select()
        .from(questionnairesTable)
        .where(eq(questionnairesTable.kloeId, kloe.id))
        .orderBy(questionnairesTable.updatedAt)
        .limit(1);

      let qSummary = "";
      if (questionnaire) {
        const answers = await db
          .select({ response: questionnaireAnswersTable.response })
          .from(questionnaireAnswersTable)
          .where(eq(questionnaireAnswersTable.questionnaireId, questionnaire.id));
        const total = answers.length;
        if (total > 0) {
          const fullyMet = answers.filter((a) => a.response === "fully_met").length;
          const partiallyMet = answers.filter((a) => a.response === "partially_met").length;
          const notMet = answers.filter((a) => a.response === "not_met").length;
          qSummary = `; questionnaire: ${fullyMet}/${total} fully met, ${partiallyMet} partially met, ${notMet} not met`;
        }
      }

      const evidenceSummary = evidence.length > 0 ? `${evidence.length} evidence items` : "no evidence";
      const actionsSummary =
        kloeActions.length > 0
          ? `${kloeActions.length} actions (${kloeActions.filter((a) => a.status === "completed").length} completed)`
          : "no actions";

      return `[${kloe.code}] Domain: ${domainMap[kloe.domainId] ?? "Unknown"} | Rating: ${kloe.rating ?? "Unrated"} | ${evidenceSummary} | ${actionsSummary}${qSummary} | Q: ${kloe.question}`;
    })
  );

  // Group by domain for structure
  const domainGroups: Record<string, string[]> = {};
  for (const summary of kloeSummaries) {
    const match = summary.match(/Domain: ([^|]+) \|/);
    const domainName = match ? match[1].trim() : "Unknown";
    if (!domainGroups[domainName]) domainGroups[domainName] = [];
    domainGroups[domainName].push(summary);
  }

  const kloeBlock = Object.entries(domainGroups)
    .map(([domain, lines]) => `=== ${domain} ===\n${lines.join("\n")}`)
    .join("\n\n");

  const prompt = `You are a CQC (Care Quality Commission) inspection expert. A UK homecare provider has asked you to generate a full readiness report across all their Key Lines of Enquiry (KLOEs).

The four CQC ratings, from best to worst:
- Outstanding: Exceptional, innovative, person-centred, strong leadership
- Good: Consistent, safe, effective, caring, well-led, responsive — all standards met
- Requires Improvement: Not consistently meeting standards
- Inadequate: Serious failings; people may be at risk

Below is a summary of all KLOEs, grouped by domain. Each line shows the KLOE code, domain, current self-assessed rating, evidence count, action count, and questionnaire completion:

${kloeBlock}

Based on this overall picture, produce a comprehensive CQC readiness report. Respond in this exact JSON format:
{
  "overallRating": "<one of: Outstanding, Good, Requires Improvement, Inadequate>",
  "overallSummary": "<3-5 sentences: overall assessment of the provider's CQC readiness, key themes>",
  "domainSummaries": [
    {
      "domainName": "<domain name>",
      "predictedRating": "<one of: Outstanding, Good, Requires Improvement, Inadequate>",
      "summary": "<2-3 sentences about this domain's strengths and gaps>"
    }
  ],
  "keyStrengths": ["<strength 1>", "<strength 2>", "<strength 3>"],
  "priorityImprovements": ["<improvement 1>", "<improvement 2>", "<improvement 3>"],
  "inspectionReadiness": "<one of: Ready, Nearly Ready, Needs Work, Not Ready>",
  "inspectionReadinessExplanation": "<1-2 sentences on overall inspection readiness>"
}`;

  const completion = await openai.chat.completions.create({
    model: "gpt-5.6-luna",
    max_completion_tokens: 1500,
    messages: [{ role: "user", content: prompt }],
    response_format: { type: "json_object" },
  });

  const rawContent = completion.choices[0]?.message?.content ?? "{}";
  let parsed: {
    overallRating?: string;
    overallSummary?: string;
    domainSummaries?: { domainName: string; predictedRating: string; summary: string }[];
    keyStrengths?: string[];
    priorityImprovements?: string[];
    inspectionReadiness?: string;
    inspectionReadinessExplanation?: string;
  } = {};
  try {
    parsed = JSON.parse(rawContent) as typeof parsed;
  } catch {
    /* leave empty */
  }

  const validRatings = ["Outstanding", "Good", "Requires Improvement", "Inadequate"];
  if (!parsed.overallRating || !validRatings.includes(parsed.overallRating)) {
    throw new ReadinessReportError("AI returned an unexpected response. Please try again.");
  }

  const reportData = {
    overallRating: parsed.overallRating,
    overallSummary: parsed.overallSummary ?? "",
    domainSummaries: parsed.domainSummaries ?? [],
    keyStrengths: parsed.keyStrengths ?? [],
    priorityImprovements: parsed.priorityImprovements ?? [],
    inspectionReadiness: parsed.inspectionReadiness ?? "",
    inspectionReadinessExplanation: parsed.inspectionReadinessExplanation ?? "",
  };

  const [savedReport] = await db
    .insert(readinessReportsTable)
    .values(reportData)
    .returning();

  if (!savedReport) {
    throw new ReadinessReportError("The readiness report could not be saved. Please try again.");
  }

  return {
    id: savedReport.id,
    ...reportData,
    createdAt: savedReport.createdAt.toISOString(),
  };
}
