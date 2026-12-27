import { openai } from "@workspace/integrations-openai-ai-server";

// Only deidentified, fixed-category counts may be passed into this function.
export type SpotCheckMonthlyAggregate = {
  month: string;
  periodBasis: string;
  scope: string;
  limitation: string;
  checks: { total: number; submitted: number; reviewed: number };
  observations: {
    key: string; meets_standard: number; concern: number; not_observed: number; not_applicable: number;
  }[];
  trainingSubjects: { subject: string; count: number }[];
  actions: { total: number; open: number; completed: number };
};

const assessmentKeys = ["overview", "strengths", "recurringConcerns", "trainingNeeds", "recommendedActions"] as const;
const assessmentSchema = {
  type: "object",
  additionalProperties: false,
  required: [...assessmentKeys],
  properties: {
    overview: { type: "string" },
    strengths: { type: "array", items: { type: "string" } },
    recurringConcerns: { type: "array", items: { type: "string" } },
    trainingNeeds: { type: "array", items: { type: "string" } },
    recommendedActions: { type: "array", items: { type: "string" } },
  },
} as const;

export class SpotCheckAIFormatError extends Error {
  constructor(message: string) { super(message); }
}

export async function generateSpotCheckAssessment(summary: SpotCheckMonthlyAggregate) {
  let completion;
  try {
    completion = await openai.chat.completions.create({
    model: "gpt-5.6-luna",
    max_completion_tokens: 8192,
    response_format: {
      type: "json_schema",
      json_schema: { name: "monthly_spot_check_assessment", strict: true, schema: assessmentSchema },
    },
    messages: [
      { role: "system", content: `You are drafting a manager's internal learning review from structured aggregate visit spot check counts only. Produce a concise overview and short arrays of strengths, recurringConcerns, trainingNeeds, and recommendedActions. Cite counts and fixed category keys when making claims. Checks can be submitted partially: for each observation, total checks minus the four reported result counts is pending/unanswered, NOT meets standard. An absence of concerns is not proof of safe care. Do not invent visits, evidence, events, people, reasons, severity, or care correctness. No CQC rating or compliance decision. If evidence is insufficient say so. Recommendations must be framed as suggestions for human review. Return empty arrays for unsupported sections.` },
      { role: "user", content: JSON.stringify(summary) },
    ],
    });
  } catch (error) {
    if ((error as { code?: string }).code === "AI_DISABLED") {
      return {
        overview: "AI assessment is switched off. Review the visit counts directly.",
        strengths: [],
        recurringConcerns: [],
        trainingNeeds: [],
        recommendedActions: [],
      };
    }
    throw error;
  }
  const choice = completion.choices[0];
  if (choice?.finish_reason !== "stop" || choice.message?.refusal || !choice.message?.content)
    throw new SpotCheckAIFormatError("AI did not complete the assessment. Please try again.");
  let parsed: unknown;
  try { parsed = JSON.parse(choice.message.content); }
  catch { throw new SpotCheckAIFormatError("AI returned invalid JSON. Please try again."); }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
    throw new SpotCheckAIFormatError("AI returned an unexpected assessment format. Please try again.");
  const fields = parsed as Record<string, unknown>;
  if (Object.keys(fields).length !== assessmentKeys.length ||
    assessmentKeys.some((key) => !Object.hasOwn(fields, key)) ||
    typeof fields.overview !== "string")
    throw new SpotCheckAIFormatError("AI returned an unexpected assessment format. Please try again.");
  for (const key of assessmentKeys.slice(1)) {
    if (!Array.isArray(fields[key]) || !fields[key].every((item: unknown) => typeof item === "string"))
      throw new SpotCheckAIFormatError("AI returned an unexpected assessment format. Please try again.");
  }
  return {
    overview: fields.overview,
    strengths: fields.strengths as string[],
    recurringConcerns: fields.recurringConcerns as string[],
    trainingNeeds: fields.trainingNeeds as string[],
    recommendedActions: fields.recommendedActions as string[],
  };
}