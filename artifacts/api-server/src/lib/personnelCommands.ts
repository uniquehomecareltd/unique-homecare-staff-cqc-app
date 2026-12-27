import { randomBytes, randomUUID } from "node:crypto";
import { preparePersonnelForm } from "./personnelForms";
import { applyFormQuestions, currentFormTemplate, previewFormQuestions } from "./personnelFormQuestions";
import { eq, and } from "drizzle-orm";
import { personnelTable as people, personnelItemsTable as items, personnelReferencesTable as references,
  personnelDocumentsTable as documents, personnelCommandsTable as receipts, usersTable } from "@workspace/db";
import { PersonnelCommandBody } from "@workspace/api-zod";
import { hashPassword } from "./auth";
import { createOneTimePin } from "./oneTimePin";
import { PortalError, portalId, requireValue, publishedPortalUrl, type PortalTx } from "./portalAccess";
import { addDefaultItems, hashPortalToken, history, itemFor, manager, personFor, personnelCategories, type Principal } from "./personnelAccess";

type Command = ReturnType<typeof PersonnelCommandBody.parse>;
const requireRevision = (actual: number, sent: number | undefined) => {
  if (actual !== sent) throw new PortalError(409, "This record has changed. Reload before saving; your edits have not been applied.");
};
const nonblank = (v: string | undefined, message: string) => { const text = v?.trim(); requireValue(text, message); return text; };
export async function executePersonnelCommand(tx: PortalTx, p: Principal, c: Command) {
  const digest = hashPortalToken(JSON.stringify(c));
  const [receipt] = await tx.select().from(receipts).where(eq(receipts.id, c.requestId));
  if (receipt) {
    if (receipt.actor !== p.key || receipt.payloadHash !== digest) throw new PortalError(409, "This request was already used for a different change.");
    const [person] = c.action === "onboard" && c.id ? await tx.select().from(people).where(eq(people.id, c.id)) : [];
    const [user] = person?.userId && p.manager ? await tx.select({ staffCode: usersTable.staffCode }).from(usersTable).where(eq(usersTable.id, person.userId)) : [];
    return { shareUrl: null, staffCode: user?.staffCode ?? null, oneTimePin: null, formPreview: null };
  }
  // Previews are read-only, so they are recomputed rather than replayed from a receipt.
  if (c.action === "preview_form_questions") {
    manager(p);
    return { shareUrl: null, staffCode: null, oneTimePin: null, formPreview: await previewFormQuestions(tx, c.category, c.formTemplateVersion, c.customQuestions) };
  }
  let shareUrl: string | null = null, staffCode: string | null = null, oneTimePin: string | null = null;
  const managerActions = ["apply_form_questions", "invite", "rotate_invite", "decision", "onboard", "configure_person", "create_reference", "revoke_reference", "verify_reference", "create_item", "edit_item", "review_item", "archive_item", "remove_document"];
  if (managerActions.includes(c.action)) manager(p);
  if (c.action === "apply_form_questions") {
    await applyFormQuestions(tx, p, c.category, c.formTemplateVersion, c.customQuestions, c.previewDigest);
  } else if (c.action === "invite") {
    const name = nonblank(c.name, "Enter the applicant name.");
    const email = nonblank(c.email, "Enter the applicant email.").toLowerCase();
    const roleApplied = nonblank(c.roleApplied, "Enter the role.");
    const token = randomBytes(32).toString("hex");
    const [person] = await tx.insert(people).values({ requestId: c.requestId, name, email, roleApplied,
      accessHash: hashPortalToken(token), accessExpiresAt: new Date(Date.now() + 14 * 86400_000),
      history: [history(p, "invited", "Application access issued; no email sent.")] }).returning();
    await addDefaultItems(tx, person.id, false);
    shareUrl = `${publishedPortalUrl("/recruitment/apply")}#${token}`;
  } else if (["rotate_invite", "save_application", "submit_application", "withdraw", "decision", "onboard", "configure_person"].includes(c.action)) {
    const person = await personFor(tx, p, portalId(c.id));
    if (c.action !== "rotate_invite") requireRevision(person.revision, c.revision);
    if (c.action === "rotate_invite") {
      requireValue(!person.userId && !["withdrawn", "rejected", "archived"].includes(person.stage), "This applicant cannot receive another invitation.");
      const token = randomBytes(32).toString("hex");
      await tx.update(people).set({ accessHash: hashPortalToken(token), accessExpiresAt: new Date(Date.now() + 14 * 86400_000),
        history: [...person.history, history(p, "invitation_replaced", "Previous application access revoked.")] }).where(eq(people.id, person.id));
      shareUrl = `${publishedPortalUrl("/recruitment/apply")}#${token}`;
    } else if (c.action === "save_application" || c.action === "submit_application") {
      // Managers may review, but cannot write declarations as the applicant.
      const employeeOwner = !!p.userId && person.userId === p.userId && person.stage === "employee";
      if (p.personId !== person.id && !employeeOwner) throw new PortalError(403, "Only the person themselves can complete their application.");
      requireValue(employeeOwner ? !person.history.some(h => h.action === "submit_application") : ["invited", "draft", "corrections"].includes(person.stage), "This application is not open for editing.");
      requireValue(c.application, "Application content is required.");
      if (c.action === "submit_application") requireValue(c.application.declaration && c.application.phone.trim() &&
        c.application.address.trim() && c.application.employmentHistory.trim() && c.application.gapExplanation.trim() &&
        c.application.qualifications.trim() && c.application.experience.trim() && c.application.referees.trim(),
        "Complete all application sections and the declaration. State none or not applicable where appropriate.");
      await tx.update(people).set({ application: c.application, revision: person.revision + 1,
        stage: employeeOwner ? "employee" : c.action === "submit_application" ? "submitted" : person.stage === "corrections" ? "corrections" : "draft",
        history: [...person.history, { ...history(p, c.action), ...(c.action === "submit_application" ? { snapshot: c.application } : {}) }] })
        .where(eq(people.id, person.id));
    } else if (c.action === "withdraw") {
      if (p.personId !== person.id) throw new PortalError(403, "Only the applicant can withdraw their application.");
      requireValue(!person.userId && !["withdrawn", "archived"].includes(person.stage), "This application is closed.");
      await tx.update(people).set({ stage: "withdrawn", accessHash: null, revision: person.revision + 1,
        history: [...person.history, history(p, "withdraw", "Applicant withdrew; records retained for review.")] }).where(eq(people.id, person.id));
    } else if (c.action === "decision") {
      requireValue(c.decision, "Choose a decision.");
      requireValue(!person.userId || c.decision === "archived", "Employee records cannot return to application stages.");
      requireValue(c.decision === "archived" || ["submitted", "offered", "accepted", "corrections"].includes(person.stage), "Review a submitted application before making this decision.");
      requireValue(c.decision !== "accepted" || person.stage === "offered", "Record a conditional offer before accepting the application.");
      const notes = nonblank(c.notes, "Record the review or decision reason.");
      await tx.update(people).set({ stage: c.decision, revision: person.revision + 1, interviewNotes: notes,
        ...(["archived", "rejected"].includes(c.decision) ? { accessHash: null } : {}),
        history: [...person.history, history(p, c.decision === "corrections" ? "corrections_requested" : `decision_${c.decision}`, notes)] }).where(eq(people.id, person.id));
    } else if (c.action === "configure_person") {
      requireValue(c.referenceRequirement !== undefined && c.referencePolicy?.trim(), "Set a reference requirement and explain the organisation's policy.");
      await tx.update(people).set({ referenceRequirement: c.referenceRequirement, referencePolicy: c.referencePolicy,
        retentionUntil: c.retentionUntil ?? null, revision: person.revision + 1,
        history: [...person.history, history(p, "policy_updated", c.referencePolicy)] }).where(eq(people.id, person.id));
    } else {
      requireValue(person.stage === "accepted" && !person.userId, "Only an accepted applicant can be converted to staff.");
      const verified = await tx.select().from(references).where(and(eq(references.personId, person.id), eq(references.status, "verified")));
      requireValue(verified.length >= person.referenceRequirement, "Verify the required references or document an appropriate policy exception first.");
      const [existing] = await tx.select({ id: usersTable.id }).from(usersTable).where(eq(usersTable.email, person.email));
      requireValue(!existing, "An account already uses this email. Do not create a duplicate; resolve the existing account first.");
      staffCode = `HR-${randomBytes(5).toString("hex").toUpperCase()}`;
      oneTimePin = createOneTimePin();
      const [first, ...rest] = person.name.split(/\s+/);
      const [user] = await tx.insert(usersTable).values({ id: randomUUID(), email: person.email, firstName: first, lastName: rest.join(" "),
        role: "staff", staffCode, passwordHash: await hashPassword(oneTimePin), forcePasswordChange: "true" }).returning();
      await tx.update(people).set({ userId: user.id, stage: "employee", accessHash: null, revision: person.revision + 1,
        history: [...person.history, history(p, "onboarded", "Staff account created; initial PIN change required. No care assignments or fitness approval.")] }).where(eq(people.id, person.id));
      await addDefaultItems(tx, person.id, true);
    }
  } else if (c.action === "create_reference") {
    const person = await personFor(tx, p, portalId(c.personId));
    requireValue(!["withdrawn", "rejected", "archived"].includes(person.stage), "This application is closed.");
    const token = randomBytes(32).toString("hex");
    await tx.insert(references).values({ requestId: c.requestId, personId: person.id, name: nonblank(c.name, "Enter the referee name."),
      email: nonblank(c.email, "Enter the referee email."), relationship: nonblank(c.relationship, "Explain the referee relationship."),
      accessHash: hashPortalToken(token), expiresAt: new Date(Date.now() + 14 * 86400_000) });
    shareUrl = `${publishedPortalUrl("/recruitment/reference")}#${token}`;
  } else if (c.action === "verify_reference" || c.action === "revoke_reference") {
    const [ref] = await tx.select().from(references).where(eq(references.id, portalId(c.id)));
    if (!ref) throw new PortalError(404, "Reference not found.");
    if (c.action === "verify_reference") {
      requireValue(ref.status === "received" && ref.response, "A received reference is required before verification.");
      await tx.update(references).set({ status: "verified", verifiedBy: p.userId, verifiedAt: new Date(),
        verificationNotes: nonblank(c.notes, "Record how the referee and reference were verified.") }).where(eq(references.id, ref.id));
    } else {
      await tx.update(references).set({ accessHash: null, status: ref.response ? ref.status : "revoked" }).where(eq(references.id, ref.id));
    }
  } else if (c.action === "create_item") {
    const person = await personFor(tx, p, portalId(c.personId));
    requireValue(person.stage !== "archived", "This personnel file is archived.");
    requireValue(c.category && personnelCategories.includes(c.category) && c.phase, "Select a category and recruitment or employment phase.");
    await tx.insert(items).values({ requestId: c.requestId, personId: person.id, title: nonblank(c.title, "Enter a paperwork title."),
      category: c.category, phase: c.phase, instructions: c.instructions ?? "", policyVersion: c.policyVersion ?? "",
      expiryDate: c.expiryDate ?? null, retentionUntil: c.retentionUntil ?? null, retentionReason: c.retentionReason ?? "",
      history: [history(p, "created")] });
  } else {
    const { item, person } = await itemFor(tx, p, portalId(c.id), c.action !== "remove_document");
    requireRevision(item.revision, c.revision);
    let patch: Partial<typeof items.$inferInsert> = {};
    if (c.action === "save_form" || c.action === "submit_form") {
      const owner = (!!p.userId && person.userId === p.userId) || person.id === p.personId;
      if (!owner) throw new PortalError(403, "Only the assigned person can complete this form.");
      if (["awaiting_verification", "verified", "not_applicable"].includes(item.status) &&
          !(item.status === "verified" && item.expiryDate && item.expiryDate < new Date().toISOString().slice(0, 10))) {
        throw new PortalError(409, "Ask a manager to request changes before editing this submitted form.");
      }
      const submit = c.action === "submit_form";
      const entry = preparePersonnelForm(item, c, submit, await currentFormTemplate(tx, item.category));
      patch = submit ? { formDraft: null, formSubmissions: [...item.formSubmissions, entry],
        status: "awaiting_verification", acknowledgedVersion: item.policyVersion,
        verifiedAt: null, verifiedBy: null }
        : { formDraft: entry, status: "draft", verifiedAt: null, verifiedBy: null };
    } else if (c.action === "save_item" || c.action === "submit_item") {
      if (item.formSubmissions.length && !p.manager) throw new PortalError(409, "Use the online form and ask your manager to request any corrections.");
      if (item.status === "verified" || item.status === "not_applicable") throw new PortalError(409, "Ask a manager to request a correction before editing this record.");
      requireValue(c.responseText !== undefined, "Enter a response.");
      if (c.action === "submit_item") {
        const docs = await tx.select().from(documents).where(and(eq(documents.itemId, item.id), eq(documents.status, "clean")));
        requireValue(c.responseText.trim() || docs.length || (item.policyVersion && c.acknowledgedVersion === item.policyVersion), "Provide a response, clean document or policy acknowledgement.");
        if (item.policyVersion) requireValue(c.acknowledgedVersion === item.policyVersion, "Acknowledge the current policy version.");
      }
      // Managers may record received evidence, but must not impersonate a staff acknowledgement.
      if (p.manager) {
        const person = await personFor(tx, p, item.personId);
        requireValue(person.userId === p.userId || (c.acknowledgedVersion ?? "") === item.acknowledgedVersion,
          "Only the assigned person can change their policy acknowledgement.");
      }
      patch = { responseText: c.responseText, acknowledgedVersion: c.acknowledgedVersion ?? "",
        status: c.action === "submit_item" ? "awaiting_verification" : "received", verifiedBy: null, verifiedAt: null };
    } else if (c.action === "edit_item") {
      requireValue(c.category && personnelCategories.includes(c.category) && c.phase, "Select category and phase.");
      requireValue(c.category === item.category || (!item.formDraft && !item.formSubmissions.length),
        "A form with saved answers cannot change category. Archive this item and create a new one.");
      requireValue(c.phase === item.phase || !item.formDraft, "Ask the owner to finish their draft before changing its phase.");
      const nextTitle = nonblank(c.title, "Enter a title.");
      const nextInstructions = c.instructions ?? "";
      const nextPolicyVersion = c.policyVersion ?? "";
      const substantiveUnchanged =
        nextTitle === item.title.trim() &&
        c.category === item.category &&
        c.phase === item.phase &&
        nextInstructions.trim() === item.instructions.trim() &&
        nextPolicyVersion.trim() === item.policyVersion.trim();
      patch = {
        title: nextTitle,
        category: c.category,
        phase: c.phase,
        instructions: nextInstructions,
        policyVersion: nextPolicyVersion,
        expiryDate: c.expiryDate ?? null,
        retentionUntil: c.retentionUntil ?? null,
        retentionReason: c.retentionReason ?? "",
        ...(substantiveUnchanged
          ? {}
          : { status: "requested", verifiedBy: null, verifiedAt: null, acknowledgedVersion: "" }),
      };
    } else if (c.action === "review_item") {
      requireValue(c.status, "Choose a review outcome.");
      const notes = nonblank(c.notes, "Record the verification evidence or reason.");
      if (c.status === "verified") {
        requireValue(!item.formDraft, "The assigned person still has an unsubmitted draft. Request a submitted form before verification.");
        const docs = await tx.select().from(documents).where(eq(documents.itemId, item.id));
        requireValue(!docs.some(d => !["clean", "removed"].includes(d.status)), "Resolve pending or quarantined documents before verification.");
        requireValue(item.responseText.trim() || docs.some(d => d.status === "clean") || item.acknowledgedVersion || notes, "Record supporting evidence.");
        if (item.policyVersion) requireValue(item.acknowledgedVersion === item.policyVersion, "The assigned person must acknowledge the current policy version.");
        requireValue(!item.expiryDate || item.expiryDate >= new Date().toISOString().slice(0, 10), "Expired checks cannot be verified as current.");
      }
      patch = { status: c.status, verifiedBy: ["verified", "not_applicable"].includes(c.status) ? p.userId : null,
        verifiedAt: ["verified", "not_applicable"].includes(c.status) ? new Date() : null };
    } else if (c.action === "archive_item") {
      nonblank(c.notes, "Record an archive reason.");
      patch = { archived: true };
    } else if (c.action === "remove_document") {
      requireValue(c.documentId, "Select a document.");
      nonblank(c.notes, "Record the removal or retention reason.");
      const [doc] = await tx.update(documents).set({ status: "removal_pending" })
        .where(and(eq(documents.id, c.documentId), eq(documents.itemId, item.id))).returning();
      if (!doc) throw new PortalError(404, "Document not found.");
      patch = { status: "requested", verifiedBy: null, verifiedAt: null };
    } else throw new PortalError(400, "Unsupported action.");
    await tx.update(items).set({ ...patch, revision: item.revision + 1,
      history: [...item.history, history(p, c.action, c.notes ?? "")] }).where(eq(items.id, item.id));
  }
  await tx.insert(receipts).values({ id: c.requestId, actor: p.key, payloadHash: digest });
  return { shareUrl, staffCode, oneTimePin, formPreview: null };
}
