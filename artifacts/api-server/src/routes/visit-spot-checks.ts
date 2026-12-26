import { and, desc, eq, gte, inArray, lt } from "drizzle-orm";
import { Router, type IRouter, type Request } from "express";
import { db, usersTable, visitSpotChecksTable, visitSpotCheckActionsTable, type VisitObservation } from "@workspace/db";
import { generateSpotCheckAssessment, SpotCheckAIFormatError } from "./visit-spot-checks-ai";
import { reconcileLinkedSource } from "../lib/clientCrossCheck";
import {
  CreateVisitSpotCheckBody, UpdateVisitSpotCheckBody, CreateVisitSpotCheckActionBody,
  UpdateVisitSpotCheckActionBody, ReviewVisitSpotCheckBody,
  GetVisitSpotCheckResponse, ListVisitSpotChecksResponse,
  UpdateVisitSpotCheckActionResponse,
} from "@workspace/api-zod";

const router: IRouter = Router();
async function afterSpotWrite(id: number, req: Request): Promise<void> {
  await reconcileLinkedSource("spotChecks", id).catch((err) =>
    req.log.error({ err }, "Saved spot check, but automatic AI review could not be reconciled"));
}
// Internal practice prompts mapped to CQC key question/KLOE themes; not an inspection rating.
const KEYS = [
  "consent_dignity", "infection_prevention", "moving_handling", "medications", "care_records", "feedback_followup",
  "safe_practice", "effective_practice", "caring_practice", "responsive_practice", "well_led_practice",
] as const;
const SUBJECTS = ["medication", "moving_handling", "safeguarding", "infection_control", "dementia",
  "communication", "documentation", "nutrition_hydration", "other"] as const;
const RESULTS = ["meets_standard", "concern", "not_observed", "not_applicable"] as const;
const emptyObservations = (): VisitObservation[] => KEYS.map((key) => ({ key, status: "pending", notes: "" }));

class RequestError extends Error {
  constructor(public statusCode: number, message: string) { super(message); }
}
function fail(statusCode: number, message: string): never { throw new RequestError(statusCode, message); }
function idParam(value: string | string[] | undefined): number {
  if (typeof value !== "string" || !/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(Number(value))) fail(400, "Invalid check or action ID.");
  return Number(value);
}
function clean(value: string | null | undefined) { return value?.trim() || null; }
function todayInServiceTimezone() {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/London", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(new Date());
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}
function validDate(value: string | null | undefined, nonFuture = false) {
  if (value == null) return;
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) &&
    new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
  if (!valid) fail(400, "Enter a real calendar date.");
  if (nonFuture && value > todayInServiceTimezone()) fail(400, "Visit date cannot be in the future.");
}
function checkObservations(value: VisitObservation[]) {
  if (value.length !== KEYS.length || new Set(value.map((v) => v.key)).size !== KEYS.length ||
    value.some((v) => !KEYS.includes(v.key as typeof KEYS[number]))) fail(400, "All eleven unique observations are required.");
}
function inputError(issues: readonly { path: PropertyKey[]; message: string }[]) {
  const issue = issues[0];
  if (!issue) return "Invalid spot check details.";
  const labels: Record<string, string> = {
    staffObserved: "Staff observed", clientIdentifier: "Client reference", visitDate: "Visit date",
    visitTime: "Visit time", purpose: "Purpose", consentResponse: "Consent response",
    consentNotes: "Consent context", strengths: "Strengths", feedback: "Feedback",
    trainingAssessment: "Training assessment", trainingNeeds: "Training need",
    observations: "Observation", subject: "subject", carerRequest: "carer's request",
    mentorRecommendation: "mentor recommendation", actionRequired: "action required",
    status: "result", notes: "explanation",
  };
  const field = issue.path.map((part) => typeof part === "number" ? ` ${part + 1}` :
    `${typeof part === "string" ? (labels[part] ?? part) : String(part)}`).join(" · ").replace(/ ·  /g, " ");
  if (issue.path[0] === "visitTime") return "Visit time: enter a valid time (HH:mm), or leave it blank.";
  if (issue.path[0] === "visitDate") return "Visit date: enter a real calendar date, or leave it blank.";
  return `${field || "Spot check"}: ${issue.message}`;
}
function asInput(body: unknown) {
  const parsed = UpdateVisitSpotCheckBody.safeParse(body);
  if (!parsed.success) fail(400, inputError(parsed.error.issues));
  const data = parsed.data;
  validDate(data.visitDate, true);
  if (data.observations) checkObservations(data.observations);
  return {
    ...(data.staffObserved !== undefined && { staffObserved: clean(data.staffObserved) }),
    ...(data.clientIdentifier !== undefined && { clientIdentifier: clean(data.clientIdentifier) }),
    ...(data.visitDate !== undefined && { visitDate: data.visitDate }),
    ...(data.visitTime !== undefined && { visitTime: clean(data.visitTime) }),
    ...(data.purpose !== undefined && { purpose: clean(data.purpose) }),
    ...(data.consentResponse !== undefined && { consentResponse: data.consentResponse }),
    ...(data.consentNotes !== undefined && { consentNotes: clean(data.consentNotes) }),
    ...(data.strengths !== undefined && { strengths: clean(data.strengths) }),
    ...(data.feedback !== undefined && { feedback: clean(data.feedback) }),
    ...(data.trainingAssessment !== undefined && { trainingAssessment: data.trainingAssessment }),
    ...(data.trainingNeeds !== undefined && { trainingNeeds: data.trainingNeeds.map((need) => ({
      ...need, carerRequest: need.carerRequest.trim(),
      mentorRecommendation: need.mentorRecommendation.trim(), actionRequired: need.actionRequired.trim(),
    })) }),
    ...(data.observations !== undefined && {
      observations: data.observations.map((item) => ({ ...item, notes: item.notes.trim() })),
    }),
  };
}
function name(user: typeof usersTable.$inferSelect) {
  return [user.firstName, user.lastName].filter(Boolean).join(" ").trim() || user.email || user.id;
}
async function access(req: Request) {
  if (!req.user) fail(401, "Not authenticated.");
  const [user] = await db.select().from(usersTable).where(eq(usersTable.id, req.user.id));
  if (!user) fail(403, "Account no longer available.");
  if (user.role !== "admin" && !user.isVisitMentor) fail(403, "Visit spot check mentor or manager access required.");
  return user;
}
async function managerAccess(req: Request) {
  if (!req.user) fail(401, "Not authenticated.");
  const [user] = await db.select({ role: usersTable.role }).from(usersTable).where(eq(usersTable.id, req.user.id));
  if (!user || user.role !== "admin") fail(403, "Manager access required.");
}
function monthParam(value: unknown): string {
  if (typeof value !== "string" || !/^\d{4}-(0[1-9]|1[0-2])$/.test(value) ||
    Number(value.slice(0, 4)) < 2000 || Number(value.slice(0, 4)) > 9998)
    fail(400, "Select a valid month (YYYY-MM).");
  return value;
}
// Explicit allowlist: never copy a full check, observation, training need or action into this payload.
// Month is the submission month in UTC, not the date of the observed visit.
async function monthlySummary(month: string) {
  const start = new Date(`${month}-01T00:00:00.000Z`);
  const end = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 1));
  const checks = await db.select({
    id: visitSpotChecksTable.id, status: visitSpotChecksTable.status,
    observations: visitSpotChecksTable.observations, trainingNeeds: visitSpotChecksTable.trainingNeeds,
  }).from(visitSpotChecksTable).where(and(
    inArray(visitSpotChecksTable.status, ["submitted", "reviewed"]),
    gte(visitSpotChecksTable.submittedAt, start), lt(visitSpotChecksTable.submittedAt, end),
  ));
  const observations = KEYS.map((key) => ({
    key, meets_standard: 0, concern: 0, not_observed: 0, not_applicable: 0,
  }));
  const trainingSubjects = SUBJECTS.map((subject) => ({ subject, count: 0 }));
  for (const check of checks) {
    for (const observation of check.observations) {
      const row = observations.find((item) => item.key === observation.key);
      if (row && RESULTS.some((result) => result === observation.status))
        row[observation.status as typeof RESULTS[number]]++;
    }
    for (const need of check.trainingNeeds) {
      const row = trainingSubjects.find((item) => item.subject === need.subject);
      if (row) row.count++;
    }
  }
  const actions = checks.length ? await db.select({ completed: visitSpotCheckActionsTable.completed })
    .from(visitSpotCheckActionsTable).where(inArray(visitSpotCheckActionsTable.checkId, checks.map((check) => check.id))) : [];
  return {
    month, periodBasis: "submittedAt UTC", scope: "submitted and reviewed checks only",
    limitation: "Structured counts only; narrative excluded. Checks may be partial: unanswered observations are not included in any result count and must not be treated as meets standard. Cannot assess individual care correctness or provide an official CQC rating.",
    checks: { total: checks.length, submitted: checks.filter((check) => check.status === "submitted").length,
      reviewed: checks.filter((check) => check.status === "reviewed").length },
    observations, trainingSubjects,
    actions: { total: actions.length, open: actions.filter((action) => !action.completed).length,
      completed: actions.filter((action) => action.completed).length },
  };
}
// Every mutating transaction locks the actor row first, then the check row.
// This serializes designation/role changes with writes and all status/child edits.
async function lockedUser(tx: Parameters<Parameters<typeof db.transaction>[0]>[0], id: string, manager = false) {
  const [user] = await tx.select().from(usersTable).where(eq(usersTable.id, id)).for("update");
  if (!user || (manager ? user.role !== "admin" : !user.isVisitMentor)) fail(403, manager ? "Manager access required." : "Mentor designation required.");
  return user;
}
async function lockedCheck(tx: Parameters<Parameters<typeof db.transaction>[0]>[0], id: number) {
  const [check] = await tx.select().from(visitSpotChecksTable).where(eq(visitSpotChecksTable.id, id)).for("update");
  if (!check) fail(404, "Visit spot check not found.");
  return check;
}
function ownDraft(check: typeof visitSpotChecksTable.$inferSelect, userId: string) {
  if (check.mentorId !== userId) fail(404, "Visit spot check not found.");
  if (check.status !== "draft") fail(409, "Submitted checks cannot be edited by mentors.");
}
function actionResponse(action: typeof visitSpotCheckActionsTable.$inferSelect) {
  return { ...action, createdAt: action.createdAt.toISOString(), updatedAt: action.updatedAt.toISOString() };
}
function serializedDetail(check: typeof visitSpotChecksTable.$inferSelect, actions: (typeof visitSpotCheckActionsTable.$inferSelect)[]) {
  return {
    ...check, createdAt: check.createdAt.toISOString(), updatedAt: check.updatedAt.toISOString(),
    submittedAt: check.submittedAt?.toISOString() ?? null,
    reviewedAt: check.reviewedAt?.toISOString() ?? null,
    actions: actions.map(actionResponse),
  };
}
function detailResponse(check: typeof visitSpotChecksTable.$inferSelect, actions: (typeof visitSpotCheckActionsTable.$inferSelect)[]) {
  return GetVisitSpotCheckResponse.parse(serializedDetail(check, actions));
}
async function detail(id: number) {
  const [check] = await db.select().from(visitSpotChecksTable).where(eq(visitSpotChecksTable.id, id));
  if (!check) fail(404, "Visit spot check not found.");
  const actions = await db.select().from(visitSpotCheckActionsTable).where(eq(visitSpotCheckActionsTable.checkId, id)).orderBy(visitSpotCheckActionsTable.id);
  return detailResponse(check, actions);
}
function validateSubmission(check: typeof visitSpotChecksTable.$inferSelect) {
  if (!check.visitDate || !check.visitDate.trim()) {
    fail(400, "Visit date is required before this spot check can be submitted or reviewed.");
  }
  validDate(check.visitDate, false);
  if (check.visitTime && !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(check.visitTime))
    fail(400, "Enter a valid visit time (HH:mm).");
  // A partial submission records what was actually observed. Pending is not a pass,
  // and no action, explanation or training assessment is invented for missing answers.
  checkObservations(check.observations);
}
// Express 5 forwards thrown async errors. Translate intentional validation and authorization failures.
router.get("/visit-spot-checks/monthly-summary", async (req, res) => {
  await managerAccess(req);
  const summary = await monthlySummary(monthParam(req.query.month));
  res.setHeader("Cache-Control", "no-store");
  res.json(summary);
});
router.post("/visit-spot-checks/monthly-assessment", async (req, res) => {
  await managerAccess(req);
  const month = monthParam(req.body?.month);
  const summary = await monthlySummary(month);
  if (!summary.checks.total) fail(422, "No submitted or reviewed spot checks in this submission month. No AI assessment was generated.");
  let assessment;
  try { assessment = await generateSpotCheckAssessment(summary); }
  catch (error) {
    if (error instanceof SpotCheckAIFormatError) fail(502, error.message);
    throw error;
  }
  res.setHeader("Cache-Control", "no-store");
  res.json({ summary, assessment });
});
router.get("/visit-spot-checks", async (req, res) => {
  const user = await access(req);
  const checks = await db.select().from(visitSpotChecksTable)
    .where(user.role === "admin" ? undefined : eq(visitSpotChecksTable.mentorId, user.id))
    .orderBy(desc(visitSpotChecksTable.updatedAt));
  const response = await Promise.all(checks.map(async (check) => {
    const actions = await db.select().from(visitSpotCheckActionsTable).where(eq(visitSpotCheckActionsTable.checkId, check.id));
    return serializedDetail(check, actions);
  }));
  res.json(ListVisitSpotChecksResponse.parse(response));
});
router.post("/visit-spot-checks", async (req, res) => {
  const parsed = CreateVisitSpotCheckBody.safeParse(req.body);
  if (!parsed.success) fail(400, inputError(parsed.error.issues));
  const fields = asInput(parsed.data);
  const id = req.user?.id;
  if (!id) fail(401, "Not authenticated.");
  const check = await db.transaction(async (tx) => {
    const user = await lockedUser(tx, id);
    const [created] = await tx.insert(visitSpotChecksTable).values({
      mentorId: user.id, mentorName: name(user), observations: emptyObservations(), ...fields,
    }).returning();
    return created;
  });
  res.status(201).json(await detail(check.id));
});
router.get("/visit-spot-checks/:id", async (req, res) => {
  const user = await access(req);
  const id = idParam(req.params.id);
  const [check] = await db.select({ mentorId: visitSpotChecksTable.mentorId }).from(visitSpotChecksTable)
    .where(and(eq(visitSpotChecksTable.id, id), user.role === "admin" ? undefined : eq(visitSpotChecksTable.mentorId, user.id)));
  if (!check) fail(404, "Visit spot check not found.");
  res.json(await detail(id));
});
router.patch("/visit-spot-checks/:id", async (req, res) => {
  const id = idParam(req.params.id), userId = req.user?.id;
  if (!userId) fail(401, "Not authenticated.");
  const fields = asInput(req.body);
  if (!Object.keys(fields).length) fail(400, "No fields provided.");
  await db.transaction(async (tx) => {
    await lockedUser(tx, userId);
    const check = await lockedCheck(tx, id);
    ownDraft(check, userId);
    await tx.update(visitSpotChecksTable).set(fields).where(eq(visitSpotChecksTable.id, id));
  });
  await afterSpotWrite(id, req);
  res.json(await detail(id));
});
router.delete("/visit-spot-checks/:id", async (req, res) => {
  const id = idParam(req.params.id), userId = req.user?.id;
  if (!userId) fail(401, "Not authenticated.");
  await db.transaction(async (tx) => {
    await lockedUser(tx, userId);
    ownDraft(await lockedCheck(tx, id), userId);
    await tx.delete(visitSpotChecksTable).where(eq(visitSpotChecksTable.id, id));
  });
  await afterSpotWrite(id, req);
  res.sendStatus(204);
});
router.post("/visit-spot-checks/:id/submit", async (req, res) => {
  const id = idParam(req.params.id), userId = req.user?.id;
  if (!userId) fail(401, "Not authenticated.");
  await db.transaction(async (tx) => {
    await lockedUser(tx, userId);
    const check = await lockedCheck(tx, id);
    ownDraft(check, userId);
    validateSubmission(check);
    await tx.update(visitSpotChecksTable).set({ status: "submitted", submittedAt: new Date() }).where(eq(visitSpotChecksTable.id, id));
  });
  await afterSpotWrite(id, req);
  res.json(await detail(id));
});
router.post("/visit-spot-checks/:id/review", async (req, res) => {
  const id = idParam(req.params.id), userId = req.user?.id;
  if (!userId) fail(401, "Not authenticated.");
  const body = ReviewVisitSpotCheckBody.safeParse(req.body);
  if (!body.success) fail(400, body.error.message);
  await db.transaction(async (tx) => {
    const manager = await lockedUser(tx, userId, true);
    const check = await lockedCheck(tx, id);
    if (check.status !== "submitted") fail(409, "Only submitted checks can be reviewed.");
    validateSubmission(check);
    await tx.update(visitSpotChecksTable).set({
      status: "reviewed", reviewedAt: new Date(), reviewedById: manager.id,
      reviewedByName: name(manager), reviewNotes: clean(body.data.reviewNotes),
    }).where(eq(visitSpotChecksTable.id, id));
  });
  await afterSpotWrite(id, req);
  res.json(await detail(id));
});
router.post("/visit-spot-checks/:id/actions", async (req, res) => {
  const id = idParam(req.params.id), userId = req.user?.id;
  if (!userId) fail(401, "Not authenticated.");
  const parsed = CreateVisitSpotCheckActionBody.safeParse(req.body);
  if (!parsed.success) fail(400, parsed.error.message);
  validDate(parsed.data.dueDate);
  if (!clean(parsed.data.title) || !clean(parsed.data.owner)) fail(400, "Action and owner are required.");
  const action = await db.transaction(async (tx) => {
    const [user] = await tx.select().from(usersTable).where(eq(usersTable.id, userId)).for("update");
    if (!user || (!user.isVisitMentor && user.role !== "admin")) fail(403, "Mentor or manager access required.");
    const check = await lockedCheck(tx, id);
    if (check.status === "draft") ownDraft(check, userId);
    else if (user.role !== "admin") fail(403, "Only a manager can change submitted check actions.");
    if (parsed.data.observationKey && !KEYS.includes(parsed.data.observationKey as typeof KEYS[number]))
      fail(400, "Invalid observation.");
    const [created] = await tx.insert(visitSpotCheckActionsTable).values({
      checkId: id, observationKey: parsed.data.observationKey ?? null,
      title: parsed.data.title.trim(), owner: parsed.data.owner.trim(), dueDate: parsed.data.dueDate,
    }).returning();
    return created;
  });
  await afterSpotWrite(id, req);
  res.status(201).json(UpdateVisitSpotCheckActionResponse.parse(actionResponse(action)));
});
router.patch("/visit-spot-checks/:id/actions/:actionId", async (req, res) => {
  const id = idParam(req.params.id), actionId = idParam(req.params.actionId), userId = req.user?.id;
  if (!userId) fail(401, "Not authenticated.");
  const parsed = UpdateVisitSpotCheckActionBody.safeParse(req.body);
  if (!parsed.success) fail(400, parsed.error.message);
  const fields = parsed.data;
  if (!Object.keys(fields).length) fail(400, "No fields provided.");
  validDate(fields.dueDate);
  if ((fields.title !== undefined && !clean(fields.title)) || (fields.owner !== undefined && !clean(fields.owner)))
    fail(400, "Action and owner cannot be blank.");
  const action = await db.transaction(async (tx) => {
    const [user] = await tx.select().from(usersTable).where(eq(usersTable.id, userId)).for("update");
    if (!user || (!user.isVisitMentor && user.role !== "admin")) fail(403, "Mentor or manager access required.");
    const check = await lockedCheck(tx, id);
    if (check.status === "draft") ownDraft(check, userId);
    else if (user.role !== "admin") fail(403, "Only a manager can change submitted check actions.");
    const [existing] = await tx.select().from(visitSpotCheckActionsTable)
      .where(and(eq(visitSpotCheckActionsTable.id, actionId), eq(visitSpotCheckActionsTable.checkId, id)));
    if (!existing) fail(404, "Action not found.");
    if ((fields.completed ?? existing.completed) && !clean(fields.completionNotes === undefined ? existing.completionNotes : fields.completionNotes))
      fail(400, "Record completion notes before marking an action complete.");
    const [updated] = await tx.update(visitSpotCheckActionsTable).set({
      ...(fields.title !== undefined && { title: fields.title.trim() }),
      ...(fields.owner !== undefined && { owner: fields.owner.trim() }),
      ...(fields.dueDate !== undefined && { dueDate: fields.dueDate }),
      ...(fields.completed !== undefined && { completed: fields.completed }),
      ...(fields.completionNotes !== undefined && { completionNotes: clean(fields.completionNotes) }),
    }).where(and(eq(visitSpotCheckActionsTable.id, actionId), eq(visitSpotCheckActionsTable.checkId, id))).returning();
    if (check.status !== "draft") {
      validateSubmission(check);
    }
    return updated;
  });
  await afterSpotWrite(id, req);
  res.json(UpdateVisitSpotCheckActionResponse.parse(actionResponse(action)));
});
router.delete("/visit-spot-checks/:id/actions/:actionId", async (req, res) => {
  const id = idParam(req.params.id), actionId = idParam(req.params.actionId), userId = req.user?.id;
  if (!userId) fail(401, "Not authenticated.");
  await db.transaction(async (tx) => {
    const [user] = await tx.select().from(usersTable).where(eq(usersTable.id, userId)).for("update");
    if (!user || (!user.isVisitMentor && user.role !== "admin")) fail(403, "Mentor or manager access required.");
    const check = await lockedCheck(tx, id);
    if (check.status === "draft") ownDraft(check, userId);
    else if (user.role !== "admin") fail(403, "Only a manager can change submitted check actions.");
    if (check.status !== "draft") fail(409, "Submitted actions cannot be deleted; update them instead.");
    const [deleted] = await tx.delete(visitSpotCheckActionsTable)
      .where(and(eq(visitSpotCheckActionsTable.id, actionId), eq(visitSpotCheckActionsTable.checkId, id))).returning();
    if (!deleted) fail(404, "Action not found.");
  });
  await afterSpotWrite(id, req);
  res.sendStatus(204);
});
router.use((error: unknown, _req: Request, res: import("express").Response, next: import("express").NextFunction) => {
  if (error instanceof RequestError) { res.status(error.statusCode).json({ error: error.message }); return; }
  next(error);
});

export default router;