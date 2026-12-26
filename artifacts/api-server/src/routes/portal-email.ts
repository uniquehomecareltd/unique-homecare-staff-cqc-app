import { Router } from "express";
import { and, desc, eq, gt, inArray, ne, sql } from "drizzle-orm";
import { db, healthFormsTable as forms, healthRoundsTable as rounds, personnelItemsTable as items,
  personnelReferencesTable as references, personnelTable as people, portalEmailDeliveriesTable as deliveries,
  usersTable } from "@workspace/db";
import { PreviewPortalEmailBody, PreviewPortalEmailResponse, SendPortalEmailBody, SendPortalEmailResponse } from "@workspace/api-zod";
import { portalActor, portalHandler, PortalError, publishedPortalUrl, type PortalTx } from "../lib/portalAccess";
import { hashPortalToken } from "../lib/personnelAccess";
import { deliveryLinkToken, deliveryMode, isPlausibleEmail, LINK_PLACEHOLDER, ORGANISATION, PREVIEW_LINK_TEXT,
  previewDigest, recipientAllowed, sendPortalEmail } from "../lib/portalEmail";

type Kind = "applicant_invite" | "referee_request" | "paperwork_reminder" | "health_reminder";
type Draft = { recipientName: string; recipientEmail: string; subject: string; text: string; blockedReason: string | null };
type Delivery = typeof deliveries.$inferSelect;

const LINK_PATHS: Partial<Record<Kind, string>> = { applicant_invite: "/recruitment/apply", referee_request: "/recruitment/reference" };
const CLOSED_STAGES = ["withdrawn", "rejected", "archived"];
const COOLDOWN_MS = 24 * 3600_000;
const STALE_SENDING_MS = 2 * 60_000;
const RETRY_WINDOW_MS = 23 * 3600_000; // inside the provider's 24-hour idempotency window
const LINK_LIFETIME_MS = 14 * 86400_000;

const fmtDate = (v: string | null) => v ? new Date(`${v}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }) : "";
const today = () => new Date().toISOString().slice(0, 10);

async function managerActor(tx: PortalTx, req: import("express").Request) {
  const actor = await portalActor(tx, req);
  if (actor.role !== "admin") throw new PortalError(403, "Manager access required.");
  return actor;
}

/** Builds the exact message the manager approves. Never reads health answers or reference responses. */
async function buildDraft(tx: PortalTx, kind: Kind, targetId: number): Promise<Draft> {
  let draft: Draft;
  if (kind === "applicant_invite") {
    const [person] = await tx.select().from(people).where(eq(people.id, targetId));
    if (!person) throw new PortalError(404, "Applicant not found.");
    draft = { recipientName: person.name, recipientEmail: person.email,
      subject: `Your application with ${ORGANISATION}`,
      text: [`Hello ${person.name},`, "",
        `You have been invited to complete an application for the role of ${person.roleApplied} with ${ORGANISATION}.`, "",
        `Open your private application form:\n${LINK_PLACEHOLDER}`, "",
        "This link is personal to you and expires 14 days after this email was sent. Please do not forward it.",
        "Please do not reply to this email with personal documents or details; use the secure form instead.",
        "If you were not expecting this email, you can ignore it."].join("\n"),
      blockedReason: person.userId || person.stage === "employee" ? "This person already has a staff account. Send a paperwork reminder instead."
        : CLOSED_STAGES.includes(person.stage) ? "This application is closed, so no invitation can be sent." : null };
  } else if (kind === "referee_request") {
    const [ref] = await tx.select().from(references).where(eq(references.id, targetId));
    if (!ref) throw new PortalError(404, "Reference request not found.");
    const [person] = await tx.select().from(people).where(eq(people.id, ref.personId));
    draft = { recipientName: ref.name, recipientEmail: ref.email,
      subject: `Reference request for ${person.name}`,
      text: [`Hello ${ref.name},`, "",
        `${person.name} has applied for the role of ${person.roleApplied} with ${ORGANISATION} and has named you as a referee (${ref.relationship}).`, "",
        `Please complete our confidential reference form:\n${LINK_PLACEHOLDER}`, "",
        "This link is personal to you and expires 14 days after this email was sent. Your reference is seen only by our managers.",
        "Please use the form rather than replying to this email. If you were not expecting this request, you can ignore it."].join("\n"),
      blockedReason: CLOSED_STAGES.includes(person.stage) ? "This application is closed, so no reference request can be sent."
        : ref.response || ref.status !== "requested" ? "This reference has already been received, verified or revoked." : null };
  } else if (kind === "paperwork_reminder") {
    const [person] = await tx.select().from(people).where(eq(people.id, targetId));
    if (!person) throw new PortalError(404, "Personnel record not found.");
    if (!person.userId) {
      return { recipientName: person.name, recipientEmail: person.email, subject: "", text: "",
        blockedReason: "Applicants complete paperwork through their application link. Email them an application link instead." };
    }
    const [user] = await tx.select().from(usersTable).where(eq(usersTable.id, person.userId));
    const list = (await tx.select().from(items).where(and(eq(items.personId, person.id), eq(items.archived, false))))
      .filter(i => !["verified", "not_applicable", "awaiting_verification"].includes(i.status) ||
        (i.status === "verified" && !!i.expiryDate && i.expiryDate < today()))
      .sort((a, b) => a.id - b.id);
    const lines = list.slice(0, 25).map(i => `- ${i.title}${i.status === "verified" ? " (renewal needed)" : i.expiryDate ? ` (due ${fmtDate(i.expiryDate)})` : ""}`);
    if (list.length > 25) lines.push(`- and ${list.length - 25} more`);
    const name = [user?.firstName, user?.lastName].filter(Boolean).join(" ") || person.name;
    draft = { recipientName: name, recipientEmail: user?.email ?? "",
      subject: `Reminder: paperwork to complete in your ${ORGANISATION} staff portal`,
      text: [`Hello ${name},`, "", `The following paperwork is waiting for you in the ${ORGANISATION} staff portal:`, "",
        lines.join("\n"), "", `Sign in with your staff code and PIN to complete it:\n${publishedPortalUrl("/staff-portal/hr")}`, "",
        "Please do not reply to this email with documents or personal details; upload them securely in the portal."].join("\n"),
      blockedReason: !user || user.archivedAt ? "This staff account is archived." : !list.length ? "There is no outstanding paperwork for this person to complete." : null };
  } else {
    const [row] = await tx.select({ form: forms, round: rounds, user: usersTable }).from(forms)
      .innerJoin(rounds, eq(rounds.id, forms.roundId)).innerJoin(usersTable, eq(usersTable.id, forms.userId)).where(eq(forms.id, targetId));
    if (!row) throw new PortalError(404, "Form not found.");
    const name = [row.user.firstName, row.user.lastName].filter(Boolean).join(" ") || row.user.staffCode || "colleague";
    draft = { recipientName: name, recipientEmail: row.user.email ?? "",
      subject: `Reminder: a form is waiting in your ${ORGANISATION} staff portal`,
      text: [`Hello ${name},`, "",
        `"${row.round.title}" is waiting for you in the ${ORGANISATION} staff portal${row.round.dueDate ? ` and is due by ${fmtDate(row.round.dueDate)}` : ""}.`, "",
        `Sign in with your staff code and PIN to complete it:\n${publishedPortalUrl("/staff-portal")}`, "",
        "Your form is private. Please do not reply to this email with any health information."].join("\n"),
      blockedReason: row.user.archivedAt ? "This staff account is archived." : row.form.status === "submitted" ? "This form has already been submitted."
        : row.round.status !== "open" ? "This round has been cancelled." : null };
  }
  if (!draft.blockedReason && !draft.recipientEmail.trim()) draft.blockedReason = "There is no email address on this record.";
  else if (!draft.blockedReason && !isPlausibleEmail(draft.recipientEmail)) draft.blockedReason = "The email address on this record does not look valid.";
  else if (!draft.blockedReason && !recipientAllowed(draft.recipientEmail))
    draft.blockedReason = "This development preview only sends to synthetic test addresses ending in @resend.dev. Real people can be emailed from the published app.";
  return draft;
}

function serialize(d: Delivery) {
  const now = Date.now();
  const stale = d.status === "sending" && now - d.updatedAt.getTime() > STALE_SENDING_MS;
  return ({ id: d.id, kind: d.kind, targetId: d.targetId, recipientName: d.recipientName,
    recipientEmail: d.recipientEmail, subject: d.subject, status: stale ? "retry_needed" : d.status,
    detail: stale ? "The send was interrupted, so the outcome is unknown. Retry this email; it will not be sent twice." : d.detail,
    providerMessageId: d.providerMessageId, attempts: d.attempts, createdAt: d.createdAt.toISOString(), updatedAt: d.updatedAt.toISOString(),
    previewDigest: d.previewDigest, canRetry: (d.status === "retry_needed" || stale) && now - d.createdAt.getTime() < RETRY_WINDOW_MS });
}
// Validate once at the response boundary; nested previews keep the wire format.
function deliveryResponse(d: Delivery) {
  return SendPortalEmailResponse.parse(serialize(d));
}

async function recentFor(tx: PortalTx, kind: Kind, targetId: number) {
  return tx.select().from(deliveries).where(and(eq(deliveries.kind, kind), eq(deliveries.targetId, targetId)))
    .orderBy(desc(deliveries.createdAt)).limit(5);
}

async function cooldownReason(tx: PortalTx, kind: Kind, targetId: number, exceptId?: string) {
  const [recent] = await tx.select().from(deliveries).where(and(eq(deliveries.kind, kind), eq(deliveries.targetId, targetId),
    inArray(deliveries.status, ["sending", "sent", "retry_needed"]), gt(deliveries.createdAt, new Date(Date.now() - COOLDOWN_MS)),
    ...(exceptId ? [ne(deliveries.id, exceptId)] : []))).orderBy(desc(deliveries.createdAt)).limit(1);
  if (!recent) return null;
  if (recent.status === "sent") return `An email was already sent ${recent.createdAt.toLocaleString("en-GB", { timeZone: "Europe/London" })}. To avoid duplicates, another can be sent 24 hours after it.`;
  return "An earlier email has not finished or its outcome is unknown. Retry that email instead of starting a new one.";
}

const router = Router();

router.post("/staff-portal/email/preview", portalHandler(async (req, res) => {
  const parsed = PreviewPortalEmailBody.strict().safeParse(req.body);
  if (!parsed.success) throw new PortalError(400, "Choose what to email.");
  const { kind, targetId } = parsed.data;
  res.json(await db.transaction(async tx => {
    await managerActor(tx, req);
    const draft = await buildDraft(tx, kind, targetId);
    const blockedReason = draft.blockedReason ?? await cooldownReason(tx, kind, targetId);
    return PreviewPortalEmailResponse.parse({ kind, targetId, recipientName: draft.recipientName, recipientEmail: draft.recipientEmail,
      subject: draft.subject, text: draft.text.replaceAll(LINK_PLACEHOLDER, PREVIEW_LINK_TEXT),
      previewDigest: previewDigest({ kind, targetId, to: draft.recipientEmail, subject: draft.subject, text: draft.text }),
      canSend: !blockedReason, blockedReason, deliveryMode: deliveryMode(), replacesLink: !!LINK_PATHS[kind],
      deliveries: (await recentFor(tx, kind, targetId)).map(serialize) });
  }));
}));

router.post("/staff-portal/email/send", portalHandler(async (req, res) => {
  const parsed = SendPortalEmailBody.strict().safeParse(req.body);
  if (!parsed.success) throw new PortalError(400, "Review the email preview before sending.");
  const { requestId, kind, targetId } = parsed.data;
  const linkPath = LINK_PATHS[kind];
  const prepared = await db.transaction(async tx => {
    const actor = await managerActor(tx, req);
    // Shares the personnel lock so link replacement cannot race other personnel commands.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('personnel_workflow'))`);
    const [existing] = await tx.select().from(deliveries).where(eq(deliveries.id, requestId));
    if (existing) {
      if (existing.actorId !== actor.id || existing.kind !== kind || existing.targetId !== targetId)
        throw new PortalError(409, "This request was already used for a different email.");
      const view = serialize(existing);
      if (!view.canRetry) return { delivery: existing, send: false };
      const draft = await buildDraft(tx, kind, targetId);
      if (draft.blockedReason) throw new PortalError(409, `This email can no longer be retried: ${draft.blockedReason}`);
      if (existing.linkHash) {
        const [current] = kind === "applicant_invite"
          ? await tx.select({ hash: people.accessHash }).from(people).where(eq(people.id, targetId))
          : await tx.select({ hash: references.accessHash }).from(references).where(eq(references.id, targetId));
        if (current?.hash !== existing.linkHash) throw new PortalError(409, "The private link in this email has since been replaced. Start a new email instead.");
      }
      const [updated] = await tx.update(deliveries).set({ status: "sending", attempts: existing.attempts + 1, updatedAt: new Date() })
        .where(eq(deliveries.id, existing.id)).returning();
      return { delivery: updated, send: true };
    }
    const draft = await buildDraft(tx, kind, targetId);
    if (draft.blockedReason) throw new PortalError(409, draft.blockedReason);
    const cooldown = await cooldownReason(tx, kind, targetId);
    if (cooldown) throw new PortalError(409, cooldown);
    const digest = previewDigest({ kind, targetId, to: draft.recipientEmail, subject: draft.subject, text: draft.text });
    if (digest !== parsed.data.previewDigest) throw new PortalError(409, "The recipient or message changed since you previewed it. Review the updated preview before sending.");
    let linkHash: string | null = null;
    if (linkPath) {
      linkHash = hashPortalToken(deliveryLinkToken(requestId));
      const expires = new Date(Date.now() + LINK_LIFETIME_MS);
      const actorName = [actor.firstName, actor.lastName].filter(Boolean).join(" ") || "Manager";
      if (kind === "applicant_invite") {
        const [person] = await tx.select().from(people).where(eq(people.id, targetId));
        await tx.update(people).set({ accessHash: linkHash, accessExpiresAt: expires,
          history: [...person.history, { at: new Date().toISOString(), action: "invitation_emailed", actor: actorName,
            notes: "Manager approved an emailed application link; any previous link was replaced." }] }).where(eq(people.id, targetId));
      } else {
        const [ref] = await tx.select().from(references).where(eq(references.id, targetId));
        const [person] = await tx.select().from(people).where(eq(people.id, ref.personId));
        await tx.update(references).set({ accessHash: linkHash, expiresAt: expires }).where(eq(references.id, targetId));
        await tx.update(people).set({ history: [...person.history, { at: new Date().toISOString(), action: "reference_request_emailed",
          actor: actorName, notes: `Manager approved an emailed reference link for ${ref.name}; any previous link was replaced.` }] })
          .where(eq(people.id, person.id));
      }
    }
    const [created] = await tx.insert(deliveries).values({ id: requestId, actorId: actor.id, kind, targetId,
      recipientName: draft.recipientName, recipientEmail: draft.recipientEmail, subject: draft.subject, messageText: draft.text,
      previewDigest: digest, linkHash, status: "sending" }).returning();
    return { delivery: created, send: true };
  });
  if (!prepared.send) { res.json(deliveryResponse(prepared.delivery)); return; }
  const d = prepared.delivery;
  const text = linkPath ? d.messageText.replaceAll(LINK_PLACEHOLDER, `${publishedPortalUrl(linkPath)}#${deliveryLinkToken(d.id)}`) : d.messageText;
  const outcome = await sendPortalEmail({ deliveryId: d.id, to: d.recipientEmail, subject: d.subject, text });
  // Only identifiers and outcome codes are logged; never recipients, message text or links.
  req.log?.info({ deliveryId: d.id, kind: d.kind, status: outcome.status, providerStatus: outcome.providerStatus }, "Portal email attempt finished");
  const [saved] = await db.transaction(tx => tx.update(deliveries).set({ status: outcome.status, providerStatus: outcome.providerStatus,
    providerMessageId: outcome.providerMessageId, detail: outcome.detail, updatedAt: new Date() })
    .where(and(eq(deliveries.id, d.id), eq(deliveries.attempts, d.attempts))).returning());
  res.json(deliveryResponse(saved ?? d));
}));

export default router;
