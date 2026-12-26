import { Router, type IRouter } from "express";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { db, clientCrossChecksTable, clientProfilesTable, feedbackRecordsTable,
  visitSpotChecksTable, monthlyAuditsTable, familySurveysTable, responsiveCareTable,
  clientProfileSharesTable, clientPlansTable, clientSourceDocumentsTable,
  kloeQuestionsTable, kloesTable, type CrossCheckIds } from "@workspace/db";
import {
  GetClientCrossCheckParams, GetClientCrossCheckResponse,
  ListClientCrossCheckCandidatesParams, ListClientCrossCheckCandidatesResponse,
  UpdateClientCrossCheckParams, UpdateClientCrossCheckBody, UpdateClientCrossCheckResponse,
  RetryClientCrossCheckParams, RetryClientCrossCheckResponse,
} from "@workspace/api-zod";
import { managerOnly, managerTransaction } from "../middlewares/managerOnly";
import { assertSourceIds, CONSENT_VERSION, EMPTY, normalizeIds, reconcile, snapshot } from "../lib/clientCrossCheck";
import { sourceScanState } from "../lib/clientSourceScanning";

const router: IRouter = Router();
router.use("/client-profiles", managerOnly);
const uuid = (id: unknown): id is string => typeof id === "string" &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
const keys = (data: unknown, allowed: string[]) =>
  data !== null && typeof data === "object" && !Array.isArray(data) &&
  Object.keys(data).every((key) => allowed.includes(key));
async function view(id: string) {
  const [[profile], [settings]] = await Promise.all([
    db.select({ id: clientProfilesTable.id, status: clientProfilesTable.status })
      .from(clientProfilesTable).where(eq(clientProfilesTable.id, id)),
    db.select().from(clientCrossChecksTable).where(eq(clientCrossChecksTable.profileId, id)),
  ]);
  if (!profile) return null;
  let stale = false;
  let comparisonBlocker: string | null = null;
  let comparedSources: { ref: string; sha256: string }[] = [];
  if (settings?.enabled && settings.consentVersion === CONSENT_VERSION && profile.status === "reviewed") {
    try {
      const current = await snapshot(id, settings.sourceIds);
      stale = !!current && current.fingerprint !== settings.fingerprint;
      if (current && !stale && settings.status === "ready" && !!settings.fingerprint) {
        comparedSources = Object.entries(current.sourceHashes)
          .filter(([ref]) => !ref.startsWith("kloe:"))
          .map(([ref, sha256]) => ({ ref, sha256 }));
      }
    } catch (error) {
      stale = true;
      comparisonBlocker = error instanceof Error ? error.message : "Current sources could not be checked. Refresh before comparing.";
    }
  }
  return {
    enabled: !!settings?.enabled, acknowledgedAt: settings?.acknowledgedAt?.toISOString() ?? null,
    acknowledgedBy: settings?.acknowledgedBy ?? null, version: settings?.version ?? 0,
    consentVersion: settings?.consentVersion ?? 0, requiredConsentVersion: CONSENT_VERSION,
    sourceIds: normalizeIds(settings?.sourceIds ?? EMPTY),
    status: !settings?.enabled ? "off" : settings.consentVersion !== CONSENT_VERSION ? "needs_consent" :
      profile.status !== "reviewed" ? "not_reviewed" : settings.status,
    stale, comparisonBlocker, error: settings?.error ?? null, analysedAt: settings?.analysedAt?.toISOString() ?? null,
     model: settings?.status === "ready" ? settings.model : null,
     fingerprint: settings?.status === "ready" ? settings.fingerprint : null,
     profileVersion: settings?.status === "ready" ? settings.profileVersion : null,
    findings: settings?.enabled && settings.consentVersion === CONSENT_VERSION &&
      profile.status === "reviewed" && !stale && settings.status === "ready" ? settings.findings : [],
    comparedSources,
  };
}

router.get("/client-profiles/:id/cross-check/candidates", async (req, res): Promise<void> => {
  const parsed = ListClientCrossCheckCandidatesParams.safeParse(req.params);
  if (!parsed.success || !uuid(req.params.id)) { res.status(400).json({ error: "Invalid profile ID." }); return; }
  const [profile] = await db.select({ id: clientProfilesTable.id }).from(clientProfilesTable)
    .where(eq(clientProfilesTable.id, parsed.data.id));
  if (!profile) { res.status(404).json({ error: "Profile not found." }); return; }
  const lookupGroup = req.query.lookupGroup;
  const lookupId = Number(req.query.lookupId);
  if ((lookupGroup !== undefined || req.query.lookupId !== undefined) &&
      (!["familySurveys", "responsiveCare"].includes(String(lookupGroup)) ||
       !Number.isSafeInteger(lookupId) || lookupId < 1)) {
    res.status(400).json({ error: "Invalid record lookup." }); return;
  }
  const [feedback, spots, audits, selected, questions, families, responsive, share, documents] = await Promise.all([
    db.select({ id: feedbackRecordsTable.id, title: feedbackRecordsTable.title, date: feedbackRecordsTable.feedbackDate })
      .from(feedbackRecordsTable).orderBy(desc(feedbackRecordsTable.id)).limit(100),
    db.select({ id: visitSpotChecksTable.id, date: visitSpotChecksTable.visitDate,
      status: visitSpotChecksTable.status, reference: visitSpotChecksTable.clientIdentifier })
      .from(visitSpotChecksTable).orderBy(desc(visitSpotChecksTable.id)).limit(100),
    db.select({ id: monthlyAuditsTable.id, month: monthlyAuditsTable.month,
      status: monthlyAuditsTable.status, reference: monthlyAuditsTable.clientIdentifier })
      .from(monthlyAuditsTable).orderBy(desc(monthlyAuditsTable.id)).limit(100),
    db.select({ sourceIds: clientCrossChecksTable.sourceIds }).from(clientCrossChecksTable)
      .where(eq(clientCrossChecksTable.profileId, profile.id)),
    db.select({ id: kloeQuestionsTable.id, text: kloeQuestionsTable.questionText,
      kloeId: kloesTable.id, code: kloesTable.code })
      .from(kloeQuestionsTable).innerJoin(kloesTable, eq(kloeQuestionsTable.kloeId, kloesTable.id))
      .orderBy(kloeQuestionsTable.id),
    db.select({ id: familySurveysTable.id, status: familySurveysTable.status,
      date: familySurveysTable.submittedAt, client: familySurveysTable.serviceUserName,
      respondent: familySurveysTable.respondentName, relationship: familySurveysTable.respondentRelationship })
      .from(familySurveysTable).where(eq(familySurveysTable.status, "submitted"))
      .orderBy(desc(familySurveysTable.id)).limit(100),
    db.select({ id: responsiveCareTable.id, date: responsiveCareTable.identifiedDate,
      status: responsiveCareTable.status, client: responsiveCareTable.clientName,
      request: responsiveCareTable.requestIdentified, trigger: responsiveCareTable.triggerType })
      .from(responsiveCareTable).orderBy(desc(responsiveCareTable.id)).limit(100),
    db.select({ careClientId: clientProfileSharesTable.careClientId }).from(clientProfileSharesTable)
      .where(eq(clientProfileSharesTable.profileId, profile.id)),
    db.select({ id: clientSourceDocumentsTable.id, fileName: clientSourceDocumentsTable.fileName,
      status: clientSourceDocumentsTable.scanStatus, error: clientSourceDocumentsTable.extractionError,
      scanStartedAt: clientSourceDocumentsTable.scanStartedAt })
      .from(clientSourceDocumentsTable).where(eq(clientSourceDocumentsTable.clientId, profile.id))
      .orderBy(desc(clientSourceDocumentsTable.uploadedAt)).limit(21),
  ]);
  const ids = normalizeIds(selected[0]?.sourceIds ?? EMPTY);
  // Keep older selections visible even when they are outside the recent page.
  const [oldFeedback, oldSpots, oldAudits, oldFamilies, oldResponsive, oldDocuments, plans] = await Promise.all([
    ids.feedback.length ? db.select({ id: feedbackRecordsTable.id, title: feedbackRecordsTable.title, date: feedbackRecordsTable.feedbackDate })
      .from(feedbackRecordsTable).where(inArray(feedbackRecordsTable.id, ids.feedback)) : [],
    ids.spotChecks.length ? db.select({ id: visitSpotChecksTable.id, date: visitSpotChecksTable.visitDate,
      status: visitSpotChecksTable.status, reference: visitSpotChecksTable.clientIdentifier })
      .from(visitSpotChecksTable).where(inArray(visitSpotChecksTable.id, ids.spotChecks)) : [],
    ids.audits.length ? db.select({ id: monthlyAuditsTable.id, month: monthlyAuditsTable.month,
      status: monthlyAuditsTable.status, reference: monthlyAuditsTable.clientIdentifier })
      .from(monthlyAuditsTable).where(inArray(monthlyAuditsTable.id, ids.audits)) : [],
    ids.familySurveys.length || lookupGroup === "familySurveys" ? db.select({ id: familySurveysTable.id, status: familySurveysTable.status,
      date: familySurveysTable.submittedAt, client: familySurveysTable.serviceUserName,
      respondent: familySurveysTable.respondentName, relationship: familySurveysTable.respondentRelationship }).from(familySurveysTable)
      .where(inArray(familySurveysTable.id, [...ids.familySurveys, ...(lookupGroup === "familySurveys" ? [lookupId] : [])])) : [],
    ids.responsiveCare.length || lookupGroup === "responsiveCare" ? db.select({ id: responsiveCareTable.id, date: responsiveCareTable.identifiedDate,
      status: responsiveCareTable.status, client: responsiveCareTable.clientName,
      request: responsiveCareTable.requestIdentified, trigger: responsiveCareTable.triggerType }).from(responsiveCareTable)
      .where(inArray(responsiveCareTable.id, [...ids.responsiveCare, ...(lookupGroup === "responsiveCare" ? [lookupId] : [])])) : [],
    ids.sourceDocuments.length ? db.select({ id: clientSourceDocumentsTable.id,
      fileName: clientSourceDocumentsTable.fileName, status: clientSourceDocumentsTable.scanStatus,
       error: clientSourceDocumentsTable.extractionError, scanStartedAt: clientSourceDocumentsTable.scanStartedAt }).from(clientSourceDocumentsTable).where(and(
      eq(clientSourceDocumentsTable.clientId, profile.id), inArray(clientSourceDocumentsTable.id, ids.sourceDocuments))) : [],
    share[0] ? db.select({ id: clientPlansTable.id, fileName: clientPlansTable.fileName,
      status: clientPlansTable.malwareStatus, scanStartedAt: clientPlansTable.malwareScanStartedAt,
      uploadedAt: clientPlansTable.uploadedAt }).from(clientPlansTable)
      .where(eq(clientPlansTable.clientId, share[0].careClientId))
      .orderBy(desc(clientPlansTable.uploadedAt), desc(clientPlansTable.id)).limit(100) : [],
  ]);
  const unique = <T extends { id: number | string }>(rows: T[]) => [...new Map(rows.map((row) => [row.id, row])).values()];
  res.setHeader("Cache-Control", "private, no-store");
  res.json(ListClientCrossCheckCandidatesResponse.parse({
    feedback: unique([...feedback, ...oldFeedback]).map((r) => ({ id: r.id, label: `#${r.id} · ${r.date} · ${r.title}` })),
    spotChecks: unique([...spots, ...oldSpots]).map((r) =>
      ({ id: r.id, label: `#${r.id} · ${r.date ?? "No date"} · ${r.reference ?? "No client reference"} · ${r.status}` })),
    audits: unique([...audits, ...oldAudits]).map((r) =>
      ({ id: r.id, label: `#${r.id} · ${r.month} · ${r.reference ?? "No client reference"} · ${r.status}` })),
    familySurveys: unique([...families, ...oldFamilies]).filter((r) => r.status === "submitted").map((r) => ({
      id: r.id, label: `#${r.id} · ${r.client} · ${r.respondent?.trim() ? `Respondent: ${r.respondent}` : "Respondent not recorded"}${r.relationship?.trim() ? ` (${r.relationship})` : ""} · ${r.date?.toISOString().slice(0, 10) ?? "Submitted, date unavailable"}`,
    })),
    responsiveCare: unique([...responsive, ...oldResponsive]).map((r) => ({
      id: r.id, label: `#${r.id} · ${r.client} · ${r.trigger} · ${r.request.slice(0, 100)}${r.request.length > 100 ? "…" : ""} · ${r.date ?? "No date"} · ${r.status}`,
    })),
    carePlans: plans.map((r, index) => ({ id: r.id,
      label: `#${r.id} · ${r.fileName} · ${index === 0 ? "CURRENT" : "HISTORICAL"} · ${r.status === "clean" ? "scan clean" : "scan required before comparison"}`,
      scanStatus: r.status, ...sourceScanState({ scanStatus: r.status, scanStartedAt: r.scanStartedAt, extractionError: null }) })),
    sourceDocuments: unique([...documents, ...oldDocuments]).map((r) => ({
      id: r.id, label: `${r.fileName} · ${r.status}${r.error ? ` · unreadable: ${r.error}` : ""}`,
      scanStatus: r.status,
       extractionError: r.error,
       ...sourceScanState({ scanStatus: r.status, scanStartedAt: r.scanStartedAt, extractionError: r.error }),
    })),
    careClientLinked: !!share[0],
    currentCarePlanId: plans[0]?.id ?? null,
    questions: questions.map((q) => ({ id: q.id, kloeId: q.kloeId, label: `${q.code} · ${q.text}` })),
  }));
});

router.get("/client-profiles/:id/cross-check", async (req, res): Promise<void> => {
  const parsed = GetClientCrossCheckParams.safeParse(req.params);
  if (!parsed.success || !uuid(req.params.id)) { res.status(400).json({ error: "Invalid profile ID." }); return; }
  const before = await view(parsed.data.id);
  if (!before) { res.status(404).json({ error: "Profile not found." }); return; }
  if (before.enabled && before.status !== "not_reviewed" && before.status !== "needs_consent")
    await reconcile(parsed.data.id, req.user!.id);
  res.setHeader("Cache-Control", "private, no-store");
  res.json(GetClientCrossCheckResponse.parse((await view(parsed.data.id))!));
});

router.put("/client-profiles/:id/cross-check", async (req, res): Promise<void> => {
  const params = UpdateClientCrossCheckParams.safeParse(req.params);
  const body = UpdateClientCrossCheckBody.safeParse(req.body);
  if (!params.success || !uuid(req.params.id) || !body.success ||
      !keys(req.body, ["enabled", "acknowledged", "version", "feedbackIds", "spotCheckIds", "auditIds",
        "familySurveyIds", "responsiveCareIds", "carePlanIds", "sourceDocumentIds"])) {
    res.status(400).json({ error: "Invalid AI review settings." }); return;
  }
  const { enabled, acknowledged, version } = body.data;
  // Revocation must always succeed, even if a selected record was deleted.
  const ids: CrossCheckIds = enabled ?
    { feedback: body.data.feedbackIds, spotChecks: body.data.spotCheckIds, audits: body.data.auditIds,
      familySurveys: body.data.familySurveyIds, responsiveCare: body.data.responsiveCareIds,
      carePlans: body.data.carePlanIds, sourceDocuments: body.data.sourceDocumentIds } : EMPTY;
  if (enabled && !acknowledged) { res.status(400).json({ error: "Confirm confidential AI processing before enabling." }); return; }
  if (enabled && !await assertSourceIds(ids, params.data.id)) { res.status(400).json({ error: "One or more selected records no longer exist or are not linked to this profile." }); return; }
  const result = await managerTransaction(req, res, async (tx) => {
    // Serialize selection changes across profiles; explicit links must never
    // cause one feedback/observation record to be read for two clients.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(74302819)`);
    const [profile] = await tx.select({ id: clientProfilesTable.id }).from(clientProfilesTable)
      .where(eq(clientProfilesTable.id, params.data.id)).for("update");
    if (!profile) return "missing" as const;
    const [current] = await tx.select().from(clientCrossChecksTable)
      .where(eq(clientCrossChecksTable.profileId, profile.id)).for("update");
    if ((current?.version ?? 0) !== version) return "conflict" as const;
    const existing = await tx.select({ profileId: clientCrossChecksTable.profileId,
      sourceIds: clientCrossChecksTable.sourceIds }).from(clientCrossChecksTable);
    if (existing.some((row) => row.profileId !== profile.id &&
        (["feedback", "spotChecks", "audits", "familySurveys", "responsiveCare"] as const)
          .some((key) => ids[key].some((id) => normalizeIds(row.sourceIds)[key].includes(id)))))
      return "in_use" as const;
    const values = {
      enabled: enabled ? 1 : 0, sourceIds: ids, version: version + 1,
      consentVersion: enabled ? CONSENT_VERSION : current?.consentVersion ?? 1,
      acknowledgedAt: enabled ? new Date() : current?.acknowledgedAt ?? null,
      acknowledgedBy: enabled ? req.user!.id : current?.acknowledgedBy ?? null,
       status: enabled ? "pending" : "off", findings: [], fingerprint: null, error: null,
      analysedAt: null, model: null, profileVersion: null, leaseToken: null, leaseUntil: null,
    };
    if (current) await tx.update(clientCrossChecksTable).set(values)
      .where(eq(clientCrossChecksTable.profileId, profile.id));
    else await tx.insert(clientCrossChecksTable).values({ ...values, profileId: profile.id });
    return "ok" as const;
  });
  if (!result) return;
  if (result.value !== "ok") {
    res.status(result.value === "missing" ? 404 : 409).json({ error: result.value === "missing" ? "Profile not found." :
      result.value === "in_use" ? "A selected record is already linked to another client. Remove it before saving." :
      "AI settings changed. Reload before saving." });
    return;
  }
  // Persist manager selections even while a source is quarantined/unreadable,
  // but do not start a comparison that is already known to be ineligible.
  const current = await view(params.data.id);
  if (enabled && !current?.comparisonBlocker) await reconcile(params.data.id, req.user!.id);
  res.setHeader("Cache-Control", "private, no-store");
  res.json(UpdateClientCrossCheckResponse.parse((await view(params.data.id))!));
});

router.post("/client-profiles/:id/cross-check/retry", async (req, res): Promise<void> => {
  const parsed = RetryClientCrossCheckParams.safeParse(req.params);
  if (!parsed.success || !uuid(req.params.id)) { res.status(400).json({ error: "Invalid profile ID." }); return; }
  const before = await view(parsed.data.id);
  if (!before) { res.status(404).json({ error: "Profile not found." }); return; }
  if (!before.enabled || before.status === "not_reviewed" || before.status === "needs_consent") {
    res.status(409).json({ error: "A reviewed profile with AI consent is required." }); return;
  }
  if (before.comparisonBlocker) {
    res.status(409).json({ error: before.comparisonBlocker }); return;
  }
  await reconcile(parsed.data.id, req.user!.id, true);
  res.setHeader("Cache-Control", "private, no-store");
  res.json(RetryClientCrossCheckResponse.parse((await view(parsed.data.id))!));
});

export default router;