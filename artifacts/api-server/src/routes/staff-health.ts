import { Router } from "express";
import { and, asc, eq, gt, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { db, healthFormsTable as forms, healthRoundsTable as rounds, staffInvitesTable, usersTable } from "@workspace/db";
import { CreateHealthRoundBody, SaveHealthFormBody, GetStaffPortalResponse, GetHealthFormResponse } from "@workspace/api-zod";
import { portalActor, portalHandler, portalId, PortalError, publishedPortalUrl, requireValue, type PortalTx } from "../lib/portalAccess";

export const healthTemplate = {
  version: 1,
  privacyNotice: "This questionnaire is for workplace support, not diagnosis or fitness-to-work approval. Drafts are private to you. Once you submit, all managers can read your responses; colleagues cannot. Responses are not used in AI reviews or general staff reports. Share only work-relevant information, not detailed diagnoses or medication histories. Prefer not to say is always available. Ask your manager about retention, correction or deletion. This form is not monitored urgently: seek appropriate immediate help rather than waiting for a response here.",
  questions: [
    { key: "support", prompt: "Would support with any health-related difficulty help you carry out your work?" },
    { key: "adjustments", prompt: "Would you like to discuss reasonable adjustments to your duties, hours, equipment or workplace?" },
    { key: "wellbeing", prompt: "Would you like support with your emotional wellbeing at work?" },
    { key: "workload", prompt: "Are workload, working patterns or fatigue affecting your wellbeing or safe working?" },
    { key: "movement", prompt: "Would you like support or a review of moving and handling tasks?" },
    { key: "equipment", prompt: "Do you need a review of protective equipment, workplace exposures or other safety arrangements?" },
    { key: "return", prompt: "Would a return-to-work or ongoing support conversation be useful?" },
    { key: "conversation", prompt: "Would you like a manager to arrange a private conversation with you?" },
  ],
};
type Actor = Awaited<ReturnType<typeof portalActor>>;
async function rows(tx: PortalTx, actor: Actor) {
  return tx.select({ form: forms, round: rounds, user: { id: usersTable.id, first: usersTable.firstName, last: usersTable.lastName, code: usersTable.staffCode, archivedAt: usersTable.archivedAt } })
    .from(forms).innerJoin(rounds, eq(rounds.id, forms.roundId)).innerJoin(usersTable, eq(usersTable.id, forms.userId))
    .where(actor.role === "admin" ? undefined : eq(forms.userId, actor.id)).orderBy(asc(forms.id));
}
function summary(row: Awaited<ReturnType<typeof rows>>[number], actor: Actor) {
  return { id: row.form.id, roundId: row.round.id, title: row.round.title, dueDate: row.round.dueDate,
    staffArchived: !!row.user.archivedAt,
    staffName: [row.user.first, row.user.last].filter(Boolean).join(" ") || row.user.code || "Staff member",
    isOwner: row.form.userId === actor.id, status: row.form.status === "submitted" ? "submitted" : row.round.status === "cancelled" ? "cancelled" : row.form.status,
    revision: row.form.revision, submittedAt: row.form.submittedAt?.toISOString() ?? null };
}
async function workspace(tx: PortalTx, actor: Actor) {
  const list = await rows(tx, actor);
  const canManage = actor.role === "admin";
  const eligible = canManage ? await tx.select({ id: usersTable.id }).from(usersTable)
    .where(and(inArray(usersTable.role, ["admin", "staff"]), isNull(usersTable.archivedAt), isNotNull(usersTable.staffCode))) : [];
  const pending = canManage ? await tx.select({ id: staffInvitesTable.id }).from(staffInvitesTable)
    .where(and(isNull(staffInvitesTable.usedAt), isNull(staffInvitesTable.cancelledAt), gt(staffInvitesTable.expiresAt, new Date()))) : [];
  const allRounds = canManage ? await tx.select().from(rounds).orderBy(asc(rounds.id)) : [];
  return GetStaffPortalResponse.parse({ canManage, eligibleRecipients: eligible.length, pendingInvites: pending.length,
    portalUrl: publishedPortalUrl(), template: healthTemplate,
    rounds: allRounds.map(r => ({ ...r, createdAt: r.createdAt.toISOString() })), forms: list.map(row => summary(row, actor)) });
}
async function detail(tx: PortalTx, actor: Actor, id: number) {
  const row = (await rows(tx, actor)).find(r => r.form.id === id);
  if (!row) throw new PortalError(404, "Form not found.");
  const own = row.form.userId === actor.id;
  const canRead = own || row.form.status === "submitted";
  return GetHealthFormResponse.parse({ summary: summary(row, actor), template: healthTemplate, instructions: row.round.instructions,
    answers: canRead ? row.form.answers : [], acknowledged: canRead ? row.form.acknowledged : false,
    canReadAnswers: canRead, canEdit: own && row.round.status === "open" && row.form.status !== "submitted" });
}
const router = Router();
router.get("/staff-portal", portalHandler(async (req, res) => {
  res.json(await db.transaction(async tx => workspace(tx, await portalActor(tx, req))));
}));
router.post("/staff-portal/health-rounds", portalHandler(async (req, res) => {
  const parsed = CreateHealthRoundBody.strict().safeParse(req.body);
  if (!parsed.success) throw new PortalError(400, "Check the title, due date and privacy acknowledgement.");
  const data = parsed.data;
  requireValue(data.privacyConfirmed && data.title.trim(), "Confirm the privacy basis and enter a title.");
  res.json(await db.transaction(async tx => {
    const actor = await portalActor(tx, req);
    if (actor.role !== "admin") throw new PortalError(403, "Manager access required.");
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('staff_health_rounds'))`);
    const [existing] = await tx.select().from(rounds).where(eq(rounds.requestId, data.requestId));
    if (existing) {
      if (existing.createdBy !== actor.id || existing.title !== data.title.trim() || existing.dueDate !== data.dueDate || existing.instructions !== data.instructions)
        throw new PortalError(409, "This request was already used for a different assignment.");
      return workspace(tx, actor);
    }
    const team = await tx.select({ id: usersTable.id }).from(usersTable)
      .where(and(inArray(usersTable.role, ["admin", "staff"]), isNull(usersTable.archivedAt), isNotNull(usersTable.staffCode))).orderBy(asc(usersTable.id));
    requireValue(team.length, "There are no registered team members to assign.");
    const [round] = await tx.insert(rounds).values({ requestId: data.requestId, createdBy: actor.id,
      title: data.title.trim(), dueDate: data.dueDate, instructions: data.instructions }).returning();
    await tx.insert(forms).values(team.map(user => ({ roundId: round.id, userId: user.id })));
    return workspace(tx, actor);
  }));
}));
router.post("/staff-portal/health-rounds/:id/cancel", portalHandler(async (req, res) => {
  res.json(await db.transaction(async tx => {
    const actor = await portalActor(tx, req);
    if (actor.role !== "admin") throw new PortalError(403, "Manager access required.");
    const [round] = await tx.update(rounds).set({ status: "cancelled" }).where(eq(rounds.id, portalId(req.params.id))).returning();
    if (!round) throw new PortalError(404, "Round not found.");
    return workspace(tx, actor);
  }));
}));
router.get("/staff-portal/health-forms/:id", portalHandler(async (req, res) => {
  res.json(await db.transaction(async tx => detail(tx, await portalActor(tx, req), portalId(req.params.id))));
}));
router.put("/staff-portal/health-forms/:id", portalHandler(async (req, res) => {
  const parsed = SaveHealthFormBody.strict().safeParse(req.body);
  if (!parsed.success) throw new PortalError(400, "Check the questionnaire answers.");
  const data = parsed.data;
  const keys = new Set(healthTemplate.questions.map(q => q.key));
  requireValue(new Set(data.answers.map(a => a.questionKey)).size === data.answers.length &&
    data.answers.every(a => keys.has(a.questionKey)), "Unknown or duplicate question.");
  if (data.submit) requireValue(data.acknowledged && data.answers.length === keys.size, "Answer every question and acknowledge the privacy notice.");
  res.json(await db.transaction(async tx => {
    const actor = await portalActor(tx, req);
    const id = portalId(req.params.id);
    const [peek] = await tx.select().from(forms).where(and(eq(forms.id, id), eq(forms.userId, actor.id)));
    if (!peek) throw new PortalError(404, "Form not found.");
    // Consistent round-before-form locking serializes cancellation and submission.
    const [round] = await tx.select().from(rounds).where(eq(rounds.id, peek.roundId)).for("update");
    const [form] = await tx.select().from(forms).where(eq(forms.id, id)).for("update");
    const answers = [...data.answers].sort((a, b) => a.questionKey.localeCompare(b.questionKey));
    const stored = [...form.answers].sort((a, b) => a.questionKey.localeCompare(b.questionKey));
    const equal = answers.length === stored.length && answers.every((a, i) =>
      a.questionKey === stored[i].questionKey && a.response === stored[i].response && a.notes === stored[i].notes) &&
      form.acknowledged === data.acknowledged;
    if (form.status === "submitted") {
      if (data.submit && equal) return detail(tx, actor, id);
      throw new PortalError(403, "Submitted responses cannot be changed. Contact a manager about a correction.");
    }
    if (round.status !== "open") throw new PortalError(403, "This questionnaire round has been cancelled.");
    if (!data.submit && equal && form.status === "draft") return detail(tx, actor, id);
    if (form.revision !== data.revision) throw new PortalError(409, "This form changed. Load the latest version before saving.");
    await tx.update(forms).set({ answers, acknowledged: data.acknowledged, revision: form.revision + 1,
      status: data.submit ? "submitted" : "draft", submittedAt: data.submit ? new Date() : null }).where(eq(forms.id, id));
    return detail(tx, actor, id);
  }));
}));
export default router;
