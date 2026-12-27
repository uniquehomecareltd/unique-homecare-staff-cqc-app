import { Router, type IRouter } from "express";
import { eq, sql } from "drizzle-orm";
import { db, kloesTable, domainsTable, evidenceTable, actionsTable, questionnairesTable, questionnaireAnswersTable, kloeQuestionsTable, readinessReportsTable } from "@workspace/db";
import {
  GetKloeParams,
  UpdateKloeParams,
  UpdateKloeBody,
  ListKloesQueryParams,
} from "@workspace/api-zod";
import { openai } from "@workspace/integrations-openai-ai-server";
import { managerOnly } from "../middlewares/managerOnly";
import { loadReviewDecisionSets } from "../lib/dataReview";
import { generateAndSaveReadinessReport, ReadinessReportError } from "../lib/readinessReportGenerator";

const router: IRouter = Router();
router.use("/kloes", managerOnly);

router.get("/kloes", async (req, res): Promise<void> => {
  const query = ListKloesQueryParams.safeParse(req.query);
  if (!query.success) {
    res.status(400).json({ error: query.error.message });
    return;
  }

  const [kloes, decisions] = await Promise.all([
    query.data.domainId
      ? db.select().from(kloesTable).where(eq(kloesTable.domainId, query.data.domainId)).orderBy(kloesTable.code)
      : db.select().from(kloesTable).orderBy(kloesTable.code),
    loadReviewDecisionSets(),
  ]);

  const result = await Promise.all(
    kloes.map(async (kloe) => {
      const [domain] = await db
        .select({ name: domainsTable.name })
        .from(domainsTable)
        .where(eq(domainsTable.id, kloe.domainId));

      const evRows = await db
        .select({ id: evidenceTable.id })
        .from(evidenceTable)
        .where(eq(evidenceTable.kloeId, kloe.id));
      const evidenceCount = evRows.filter((e) => !decisions.archived.evidence.has(e.id)).length;

      const actRows = await db
        .select({ id: actionsTable.id })
        .from(actionsTable)
        .where(eq(actionsTable.kloeId, kloe.id));
      const actionCount = actRows.filter((a) => !decisions.archived.action.has(a.id)).length;

      return {
        ...kloe,
        domainName: domain?.name ?? "",
        evidenceCount,
        actionCount,
        createdAt: kloe.createdAt.toISOString(),
        updatedAt: kloe.updatedAt.toISOString(),
      };
    })
  );

  res.json(result);
});

// GET /api/kloes/readiness-reports — saved AI readiness reports, newest first
router.get("/kloes/readiness-reports", async (req, res): Promise<void> => {
  if (!req.isAuthenticated()) { res.status(401).json({ error: "Not authenticated." }); return; }

  const reports = await db
    .select()
    .from(readinessReportsTable)
    .orderBy(sql`${readinessReportsTable.createdAt} DESC`);

  res.json(reports.map((report) => ({
    id: report.id,
    overallRating: report.overallRating,
    overallSummary: report.overallSummary,
    domainSummaries: report.domainSummaries,
    keyStrengths: report.keyStrengths,
    priorityImprovements: report.priorityImprovements,
    inspectionReadiness: report.inspectionReadiness,
    inspectionReadinessExplanation: report.inspectionReadinessExplanation,
    createdAt: report.createdAt.toISOString(),
  })));
});

router.get("/kloes/:id", async (req, res): Promise<void> => {
  const raw = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const parsed = GetKloeParams.safeParse({ id: raw });
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }

  const [kloe] = await db
    .select()
    .from(kloesTable)
    .where(eq(kloesTable.id, parsed.data.id));

  if (!kloe) {
    res.status(404).json({ error: "KLOE not found" });
    return;
  }

  const [domain] = await db
    .select({ name: domainsTable.name })
    .from(domainsTable)
    .where(eq(domainsTable.id, kloe.domainId));

  const [decisions, rawEvidence, rawActions] = await Promise.all([
    loadReviewDecisionSets(),
    db
      .select()
      .from(evidenceTable)
      .where(eq(evidenceTable.kloeId, kloe.id))
      .orderBy(evidenceTable.createdAt),
    db
      .select()
      .from(actionsTable)
      .where(eq(actionsTable.kloeId, kloe.id))
      .orderBy(actionsTable.createdAt),
  ]);
  const evidence = rawEvidence.filter((e) => !decisions.archived.evidence.has(e.id));
  const actions = rawActions.filter((a) => !decisions.archived.action.has(a.id));

  const evidenceWithCode = evidence.map((e) => ({
    ...e,
    kloeCode: kloe.code,
    createdAt: e.createdAt.toISOString(),
    updatedAt: e.updatedAt.toISOString(),
  }));

  const actionsWithCode = actions.map((a) => ({
    ...a,
    kloeCode: kloe.code,
    createdAt: a.createdAt.toISOString(),
    updatedAt: a.updatedAt.toISOString(),
    completedAt: a.completedAt ? a.completedAt.toISOString() : null,
  }));

  res.json({
    ...kloe,
    domainName: domain?.name ?? "",
    evidence: evidenceWithCode,
    actions: actionsWithCode,
    createdAt: kloe.createdAt.toISOString(),
    updatedAt: kloe.updatedAt.toISOString(),
  });
});

router.patch("/kloes/:id", async (req, res): Promise<void> => {
  const raw = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const params = UpdateKloeParams.safeParse({ id: raw });
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }

  const body = UpdateKloeBody.safeParse(req.body);
  if (!body.success) {
    res.status(400).json({ error: body.error.message });
    return;
  }

  const updateData: Record<string, unknown> = {};
  if (body.data.rating !== undefined) updateData.rating = body.data.rating;
  if (body.data.notes !== undefined) updateData.notes = body.data.notes;

  const [kloe] = await db
    .update(kloesTable)
    .set(updateData)
    .where(eq(kloesTable.id, params.data.id))
    .returning();

  if (!kloe) {
    res.status(404).json({ error: "KLOE not found" });
    return;
  }

  const [domain] = await db
    .select({ name: domainsTable.name })
    .from(domainsTable)
    .where(eq(domainsTable.id, kloe.domainId));

  const [decisions, evRows, actRows] = await Promise.all([
    loadReviewDecisionSets(),
    db.select({ id: evidenceTable.id }).from(evidenceTable).where(eq(evidenceTable.kloeId, kloe.id)),
    db.select({ id: actionsTable.id }).from(actionsTable).where(eq(actionsTable.kloeId, kloe.id)),
  ]);
  const evidenceCount = evRows.filter((e) => !decisions.archived.evidence.has(e.id)).length;
  const actionCount = actRows.filter((a) => !decisions.archived.action.has(a.id)).length;

  res.json({
    ...kloe,
    domainName: domain?.name ?? "",
    evidenceCount,
    actionCount,
    createdAt: kloe.createdAt.toISOString(),
    updatedAt: kloe.updatedAt.toISOString(),
  });
});

// POST /api/kloes/:id/suggest-rating — AI-generated CQC rating suggestion
router.post("/kloes/:id/suggest-rating", async (req, res): Promise<void> => {
  if (!req.isAuthenticated()) { res.status(401).json({ error: "Not authenticated." }); return; }
  const raw = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const params = GetKloeParams.safeParse({ id: raw });
  if (!params.success) { res.status(400).json({ error: "Invalid KLOE id." }); return; }
  const id = params.data.id;

  const [kloe] = await db.select().from(kloesTable).where(eq(kloesTable.id, id));
  if (!kloe) { res.status(404).json({ error: "KLOE not found." }); return; }

  const [domain] = await db.select({ name: domainsTable.name }).from(domainsTable).where(eq(domainsTable.id, kloe.domainId));
  const decisions = await loadReviewDecisionSets();
  const evidence = (await db.select().from(evidenceTable).where(eq(evidenceTable.kloeId, id))).filter((e) => !decisions.archived.evidence.has(e.id));
  const actions = (await db.select().from(actionsTable).where(eq(actionsTable.kloeId, id))).filter((a) => !decisions.archived.action.has(a.id));

  // Fetch questionnaire answers if a questionnaire exists for this KLOE
  const [questionnaire] = await db
    .select()
    .from(questionnairesTable)
    .where(eq(questionnairesTable.kloeId, id))
    .orderBy(questionnairesTable.updatedAt)
    .limit(1);

  let answerSummary = "No self-assessment questionnaire completed yet.";
  if (questionnaire) {
    const answers = await db
      .select({ response: questionnaireAnswersTable.response, evidenceNotes: questionnaireAnswersTable.evidenceNotes, actionsRequired: questionnaireAnswersTable.actionsRequired, questionId: questionnaireAnswersTable.questionId })
      .from(questionnaireAnswersTable)
      .where(eq(questionnaireAnswersTable.questionnaireId, questionnaire.id));

    const questions = await db.select({ id: kloeQuestionsTable.id, questionText: kloeQuestionsTable.questionText }).from(kloeQuestionsTable).where(eq(kloeQuestionsTable.kloeId, id));
    const questionMap = Object.fromEntries(questions.map(q => [q.id, q.questionText]));

    const fullyMet = answers.filter(a => a.response === "fully_met").length;
    const partiallyMet = answers.filter(a => a.response === "partially_met").length;
    const notMet = answers.filter(a => a.response === "not_met").length;
    const na = answers.filter(a => a.response === "not_applicable").length;
    const total = answers.length;

    const notMetDetails = answers
      .filter(a => a.response === "not_met" || a.response === "partially_met")
      .map(a => {
        const qText = questionMap[a.questionId] ?? `Question ${a.questionId}`;
        const parts = [`Q: ${qText}`, `Status: ${a.response}`];
        if (a.evidenceNotes) parts.push(`Evidence notes: ${a.evidenceNotes}`);
        if (a.actionsRequired) parts.push(`Actions required: ${a.actionsRequired}`);
        return parts.join(" | ");
      })
      .slice(0, 10);

    answerSummary = `Self-assessment status: ${questionnaire.status}\nAnswers: ${fullyMet} fully met, ${partiallyMet} partially met, ${notMet} not met, ${na} N/A out of ${total} questions.\n`;
    if (notMetDetails.length > 0) answerSummary += `\nGap areas:\n${notMetDetails.join("\n")}`;
    if (questionnaire.notes) answerSummary += `\nQuestionnaire notes: ${questionnaire.notes}`;
  }

  const evidenceSummary = evidence.length === 0
    ? "No evidence linked."
    : evidence.map(e => `- ${e.title} (${e.evidenceType})${e.description ? ": " + e.description : ""}`).join("\n");

  const actionsSummary = actions.length === 0
    ? "No improvement actions recorded."
    : actions.map(a => `- [${a.status}] ${a.title}${a.description ? ": " + a.description : ""}`).join("\n");

  const prompt = `You are a CQC (Care Quality Commission) inspection expert helping a UK homecare provider rate their compliance.

The four CQC ratings, from best to worst, are:
- Outstanding: Exceptional practice, going above and beyond, innovation, person-centred, strong leadership
- Good: Consistent, safe, effective, caring, well-led, responsive — all standards met
- Requires Improvement: Not consistently meeting standards; some areas need improvement
- Inadequate: Serious failings; people may be at risk

KLOE (Key Line of Enquiry): ${domain?.name ?? "Unknown"} domain
Code: ${kloe.code}
Question: ${kloe.question}

General notes: ${kloe.notes || "None recorded."}

Evidence provided:
${evidenceSummary}

Questionnaire self-assessment:
${answerSummary}

Improvement actions:
${actionsSummary}

Based on ALL the above, suggest ONE CQC rating from exactly these options: Outstanding, Good, Requires Improvement, Inadequate.

Respond in this exact JSON format:
{
  "rating": "<one of: Outstanding, Good, Requires Improvement, Inadequate>",
  "explanation": "<2-4 sentences explaining why this rating is appropriate, referencing specific evidence or gaps>"
}`;

  let completion;
  try {
    completion = await openai.chat.completions.create({
      model: "gpt-5.6-luna",
      max_completion_tokens: 512,
      messages: [{ role: "user", content: prompt }],
      response_format: { type: "json_object" },
    });
  } catch (error) {
    if ((error as { code?: string }).code === "AI_DISABLED") {
      res.json({ unavailable: true, rating: null, explanation: "AI suggestions are switched off." });
      return;
    }
    throw error;
  }

  const rawContent = completion.choices[0]?.message?.content ?? "{}";
  let parsed: { rating?: string; explanation?: string } = {};
  try { parsed = JSON.parse(rawContent) as typeof parsed; } catch { /* leave empty */ }

  const validRatings = ["Outstanding", "Good", "Requires Improvement", "Inadequate"];
  if (!parsed.rating || !validRatings.includes(parsed.rating)) {
    res.status(500).json({ error: "AI returned an unexpected rating. Please try again." });
    return;
  }

  res.json({ rating: parsed.rating, explanation: parsed.explanation ?? "" });
});

// POST /api/kloes/:id/suggest-actions — AI-generated improvement actions for a low-rated KLOE
router.post("/kloes/:id/suggest-actions", async (req, res): Promise<void> => {
  if (!req.isAuthenticated()) { res.status(401).json({ error: "Not authenticated." }); return; }

  const raw = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const params = GetKloeParams.safeParse({ id: raw });
  if (!params.success) { res.status(400).json({ error: "Invalid KLOE id." }); return; }
  const id = params.data.id;

  const [kloe] = await db.select().from(kloesTable).where(eq(kloesTable.id, id));
  if (!kloe) { res.status(404).json({ error: "KLOE not found." }); return; }

  const allowedRatings = ["Requires Improvement", "Inadequate"];
  if (!kloe.rating || !allowedRatings.includes(kloe.rating)) {
    res.status(400).json({ error: "Improvement suggestions are only available for KLOEs rated Requires Improvement or Inadequate." });
    return;
  }

  const [domain] = await db.select({ name: domainsTable.name }).from(domainsTable).where(eq(domainsTable.id, kloe.domainId));
  const decisions = await loadReviewDecisionSets();
  const evidence = (await db.select().from(evidenceTable).where(eq(evidenceTable.kloeId, id))).filter((e) => !decisions.archived.evidence.has(e.id));
  const actions = (await db.select().from(actionsTable).where(eq(actionsTable.kloeId, id))).filter((a) => !decisions.archived.action.has(a.id));

  // Fetch questionnaire answers for gap areas
  const [questionnaire] = await db
    .select()
    .from(questionnairesTable)
    .where(eq(questionnairesTable.kloeId, id))
    .orderBy(questionnairesTable.updatedAt)
    .limit(1);

  let gapSummary = "No self-assessment questionnaire completed yet.";
  if (questionnaire) {
    const answers = await db
      .select({ response: questionnaireAnswersTable.response, evidenceNotes: questionnaireAnswersTable.evidenceNotes, actionsRequired: questionnaireAnswersTable.actionsRequired, questionId: questionnaireAnswersTable.questionId })
      .from(questionnaireAnswersTable)
      .where(eq(questionnaireAnswersTable.questionnaireId, questionnaire.id));

    const questions = await db.select({ id: kloeQuestionsTable.id, questionText: kloeQuestionsTable.questionText }).from(kloeQuestionsTable).where(eq(kloeQuestionsTable.kloeId, id));
    const questionMap = Object.fromEntries(questions.map(q => [q.id, q.questionText]));

    const notMetDetails = answers
      .filter(a => a.response === "not_met" || a.response === "partially_met")
      .map(a => {
        const qText = questionMap[a.questionId] ?? `Question ${a.questionId}`;
        const parts = [`- ${a.response === "not_met" ? "Not met" : "Partially met"}: ${qText}`];
        if (a.evidenceNotes) parts.push(`  Evidence notes: ${a.evidenceNotes}`);
        if (a.actionsRequired) parts.push(`  Actions noted: ${a.actionsRequired}`);
        return parts.join("\n");
      })
      .slice(0, 12);

    const fullyMet = answers.filter(a => a.response === "fully_met").length;
    const partiallyMet = answers.filter(a => a.response === "partially_met").length;
    const notMet = answers.filter(a => a.response === "not_met").length;
    const total = answers.length;

    gapSummary = `Self-assessment: ${fullyMet} fully met, ${partiallyMet} partially met, ${notMet} not met out of ${total} questions.`;
    if (notMetDetails.length > 0) gapSummary += `\n\nGap areas:\n${notMetDetails.join("\n")}`;
    if (questionnaire.notes) gapSummary += `\n\nQuestionnaire notes: ${questionnaire.notes}`;
  }

  const evidenceSummary = evidence.length === 0
    ? "No evidence linked."
    : evidence.map(e => `- ${e.title} (${e.evidenceType})${e.description ? ": " + e.description : ""}`).join("\n");

  const existingActions = actions.length === 0
    ? "No existing improvement actions."
    : actions.map(a => `- [${a.status}] ${a.title}`).join("\n");

  const prompt = `You are a CQC (Care Quality Commission) compliance expert helping a UK homecare provider improve their inspection rating.

The provider has rated the following KLOE (Key Line of Enquiry) as "${kloe.rating}", which means it needs improvement.

KLOE Details:
- Domain: ${domain?.name ?? "Unknown"}
- Code: ${kloe.code}
- Question: ${kloe.question}
- Current Rating: ${kloe.rating}
- Notes: ${kloe.notes || "None recorded."}

Evidence currently linked:
${evidenceSummary}

Self-assessment gaps:
${gapSummary}

Existing improvement actions already planned:
${existingActions}

Your task: Generate 3-5 specific, practical improvement actions that would help this provider address the gaps identified and move towards a "Good" CQC rating for this KLOE.

Requirements for each action:
- Must be specific and actionable (not vague)
- Must be appropriate for a UK homecare setting
- Should address the identified gaps
- Should not duplicate existing actions already planned
- Must include a suggested priority (High, Medium, or Low)

Respond in this exact JSON format:
{
  "actions": [
    {
      "title": "<concise action title, max 80 characters>",
      "description": "<specific detail on what to do, why it matters for CQC compliance, and how to measure completion>",
      "priority": "<High, Medium, or Low>"
    }
  ]
}`;

  let completion;
  try {
    completion = await openai.chat.completions.create({
      model: "gpt-5.6-luna",
      max_completion_tokens: 1024,
      messages: [{ role: "user", content: prompt }],
      response_format: { type: "json_object" },
    });
  } catch (error) {
    if ((error as { code?: string }).code === "AI_DISABLED") {
      res.json({ unavailable: true, actions: [] });
      return;
    }
    throw error;
  }

  const rawContent = completion.choices[0]?.message?.content ?? "{}";
  let parsed: { actions?: { title: string; description: string; priority: string }[] } = {};
  try { parsed = JSON.parse(rawContent) as typeof parsed; } catch { /* leave empty */ }

  if (!parsed.actions || !Array.isArray(parsed.actions) || parsed.actions.length === 0) {
    res.status(500).json({ error: "AI returned an unexpected response. Please try again." });
    return;
  }

  const validPriorities = ["High", "Medium", "Low"];
  const suggestedActions = parsed.actions.slice(0, 5).map(a => ({
    title: String(a.title ?? "").slice(0, 80),
    description: String(a.description ?? ""),
    priority: validPriorities.includes(a.priority) ? a.priority : "Medium",
  }));

  res.json({ actions: suggestedActions });
});

// POST /api/kloes/suggest-overall-rating — AI overall readiness report across all KLOEs
router.post("/kloes/suggest-overall-rating", async (req, res): Promise<void> => {
  if (!req.isAuthenticated()) { res.status(401).json({ error: "Not authenticated." }); return; }
  try {
    const report = await generateAndSaveReadinessReport();
    res.json(report);
  } catch (err) {
    if ((err as { code?: string }).code === "AI_DISABLED") {
      res.json({ unavailable: true });
      return;
    }
    if (err instanceof ReadinessReportError) {
      res.status(500).json({ error: err.message });
      return;
    }
    throw err;
  }
});

export default router;
