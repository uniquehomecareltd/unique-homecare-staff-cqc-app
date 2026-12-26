import { Router, type Request } from "express";
import { and, eq } from "drizzle-orm";
import { db, clientAssignmentsTable, clientFormsTable as forms, clientFormLinksTable as links, clientsTable, type ClientFormHistory } from "@workspace/db";
import {
  CreateClientFormLinkBody, CreateClientFormLinkResponse, GetClientFormResponse, ListClientFormLinksResponse, ListClientFormsResponse,
  RevokeClientFormLinkResponse, SaveClientFormBody, SaveClientFormResponse,
} from "@workspace/api-zod";
import { portalActor, portalHandler, portalId, PortalError, requireValue, type PortalTx } from "../lib/portalAccess";
import { hashFormLinkToken, linkSummary, newFormLinkToken } from "../lib/clientFormLinks";
import { clientFormTemplate, clientFormTemplates, type ClientFormTemplate } from "../lib/clientFormTemplates";

// Online admission and assessment paperwork for each client. Managers complete
// and edit every form. Assigned carers may read completed forms marked as shared
// (About me, holistic assessment); contracts, enquiries and suitability
// decisions stay with managers.
const router = Router();
type Actor = Awaited<ReturnType<typeof portalActor>>;
type Row = typeof forms.$inferSelect;

const nameOf = (a: Actor) => [a.firstName, a.lastName].filter(Boolean).join(" ") || a.staffCode || a.email || "Manager";
const isManager = (a: Actor) => a.role === "admin";

async function scope(t: PortalTx, req: Request, lock = false) {
  const actor = await portalActor(t, req);
  const id = portalId(req.params.id);
  const query = t.select({ id: clientsTable.id }).from(clientsTable).where(eq(clientsTable.id, id));
  const [client] = lock ? await query.for("update") : await query;
  if (!client) throw new PortalError(404, "Client not found.");
  if (!isManager(actor)) {
    const [assigned] = await t.select({ staffId: clientAssignmentsTable.staffId }).from(clientAssignmentsTable)
      .where(and(eq(clientAssignmentsTable.clientId, id), eq(clientAssignmentsTable.staffId, actor.id)));
    if (!assigned) throw new PortalError(404, "Client not found.");
  }
  return { actor, clientId: id };
}
const visible = (actor: Actor, tpl: ClientFormTemplate, row?: Row) =>
  isManager(actor) || (tpl.sharedWithCarers && row?.status === "completed");

const summary = (tpl: ClientFormTemplate, row?: Row) => ({
  key: tpl.key, code: tpl.code, title: tpl.title, sharedWithCarers: tpl.sharedWithCarers,
  status: row?.status ?? "not_started", revision: row?.revision ?? 0,
  updatedAt: row?.updatedAt.toISOString() ?? null, updatedByName: row?.updatedByName ?? "",
  completedAt: row?.completedAt?.toISOString() ?? null, completedByName: row?.completedByName ?? null,
});
const record = (actor: Actor, tpl: ClientFormTemplate, row?: Row) => ({
  ...summary(tpl, row), canEdit: isManager(actor), template: tpl,
  answers: row?.answers ?? Object.fromEntries(tpl.sections.flatMap((s) => s.fields).filter((f) => f.default).map((f) => [f.key, f.default])),
  history: row?.history ?? [], outdatedTemplate: !!row && row.templateVersion !== tpl.version,
});
function templateFor(key: unknown) {
  const tpl = typeof key === "string" ? clientFormTemplate(key) : undefined;
  if (!tpl) throw new PortalError(404, "Form not found.");
  return tpl;
}

/** Normalises answers to the template; enforces required fields only when completing. */
export function prepareClientFormAnswers(tpl: ClientFormTemplate, input: Record<string, string>, complete: boolean) {
  const fields = tpl.sections.flatMap((s) => s.fields);
  const keys = new Set(fields.map((f) => f.key));
  if (Object.keys(input).some((k) => !keys.has(k))) throw new PortalError(400, "This form contains an unknown field. Reload and try again.");
  const answers: Record<string, string> = {};
  const missing: string[] = [];
  for (const field of fields) {
    const value = (input[field.key] ?? "").trim();
    requireValue(value.length <= 10000, `${field.label} is too long.`);
    if (value && field.kind === "select") requireValue(field.options.includes(value), `Choose an option for ${field.label}.`);
    if (value && field.kind === "date") {
      const d = new Date(`${value}T00:00:00Z`);
      requireValue(/^\d{4}-\d{2}-\d{2}$/.test(value) && !isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value, `Enter a valid date for ${field.label}.`);
    }
    if (value && field.kind === "datetime") requireValue(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value) && !isNaN(new Date(value).getTime()), `Enter a valid date and time for ${field.label}.`);
    if (value && field.kind === "email") requireValue(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value), `Enter a valid email for ${field.label}.`);
    if (complete && field.required && !value) missing.push(field.label);
    if (value) answers[field.key] = value;
  }
  if (missing.length) throw new PortalError(400, `Complete these fields before marking the form complete: ${missing.slice(0, 5).join("; ")}${missing.length > 5 ? ` and ${missing.length - 5} more` : ""}.`);
  return answers;
}

router.get("/clients/:id/forms", portalHandler(async (req, res) => {
  res.json(ListClientFormsResponse.parse(await db.transaction(async (t) => {
    const { actor, clientId } = await scope(t, req);
    const rows = await t.select().from(forms).where(eq(forms.clientId, clientId));
    const byKey = new Map(rows.map((r) => [r.formKey, r]));
    return { canEdit: isManager(actor), forms: clientFormTemplates.filter((tpl) => visible(actor, tpl, byKey.get(tpl.key)))
      .map((tpl) => summary(tpl, byKey.get(tpl.key))) };
  })));
}));

router.get("/clients/:id/forms/:formKey", portalHandler(async (req, res) => {
  const tpl = templateFor(req.params.formKey);
  res.json(GetClientFormResponse.parse(await db.transaction(async (t) => {
    const { actor, clientId } = await scope(t, req);
    const [row] = await t.select().from(forms).where(and(eq(forms.clientId, clientId), eq(forms.formKey, tpl.key)));
    if (!visible(actor, tpl, row)) throw new PortalError(404, "Form not found.");
    return record(actor, tpl, row);
  })));
}));

router.put("/clients/:id/forms/:formKey", portalHandler(async (req, res) => {
  const tpl = templateFor(req.params.formKey);
  const parsed = SaveClientFormBody.strict().safeParse(req.body);
  if (!parsed.success) throw new PortalError(400, "Check the form answers and try again.");
  const data = parsed.data;
  if (data.templateVersion !== tpl.version) throw new PortalError(409, "This form has been updated. Reload it before saving.");
  res.json(SaveClientFormResponse.parse(await db.transaction(async (t) => {
    const { actor, clientId } = await scope(t, req, true);
    if (!isManager(actor)) throw new PortalError(403, "Only managers can edit client forms.");
    const answers = prepareClientFormAnswers(tpl, data.answers, data.complete);
    const [current] = await t.select().from(forms).where(and(eq(forms.clientId, clientId), eq(forms.formKey, tpl.key))).for("update");
    if ((current?.revision ?? 0) !== data.revision)
      throw new PortalError(409, "Someone else saved this form while you were editing. Reload to see their changes; your edits were not saved.");
    const now = new Date();
    const by = nameOf(actor);
    const wasComplete = current?.status === "completed";
    const action = data.complete ? (wasComplete ? "updated_completed" : "completed") : wasComplete ? "reopened" : current ? "draft_saved" : "started";
    const entry: ClientFormHistory = { at: now.toISOString(), action, actor: by,
      notes: action === "reopened" ? "Saved as a draft; mark complete again when finished." : "" };
    const values = { templateVersion: tpl.version, answers, status: data.complete ? "completed" as const : "draft" as const,
      updatedBy: actor.id, updatedByName: by, updatedAt: now,
      completedByName: data.complete ? by : null, completedAt: data.complete ? now : null };
    const [row] = current
      ? await t.update(forms).set({ ...values, revision: current.revision + 1, history: [...current.history, entry].slice(-200) })
        .where(eq(forms.id, current.id)).returning()
      : await t.insert(forms).values({ ...values, clientId, formKey: tpl.key, revision: 1, history: [entry] }).returning();
    return record(actor, tpl, row);
  })));
}));

// Fill-in-and-sign links (manager-only). One link can cover several chosen forms.
// The raw token is returned once, at creation.
async function managerScope(t: PortalTx, req: Request, lock = false) {
  const s = await scope(t, req, lock);
  if (!isManager(s.actor)) throw new PortalError(403, "Only managers can share client forms.");
  return s;
}

router.get("/clients/:id/form-links", portalHandler(async (req, res) => {
  res.setHeader("Cache-Control", "private, no-store");
  res.json(ListClientFormLinksResponse.parse(await db.transaction(async (t) => {
    const { clientId } = await managerScope(t, req);
    const rows = await t.select().from(links).where(eq(links.clientId, clientId));
    return rows.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()).map((r) => linkSummary(r));
  })));
}));

router.post("/clients/:id/form-links", portalHandler(async (req, res) => {
  const parsed = CreateClientFormLinkBody.strict().safeParse(req.body);
  if (!parsed.success || !parsed.data.recipientName.trim()) throw new PortalError(400, "Choose at least one form, enter who the link is for and how long it should last (1 to 60 days).");
  const formKeys = parsed.data.formKeys.map((k) => templateFor(k).key);
  if (new Set(formKeys).size !== formKeys.length) throw new PortalError(400, "Each form can only be included once.");
  const token = newFormLinkToken();
  const row = await db.transaction(async (t) => {
    const { actor, clientId } = await managerScope(t, req, true);
    const now = new Date();
    const [created] = await t.insert(links).values({
      clientId, formKeys, tokenHash: hashFormLinkToken(token), recipientName: parsed.data.recipientName.trim(),
      createdBy: actor.id, createdByName: nameOf(actor), createdAt: now,
      expiresAt: new Date(now.getTime() + parsed.data.expiresInDays * 86_400_000),
    }).returning();
    return created;
  });
  res.setHeader("Cache-Control", "private, no-store");
  res.status(201).json(CreateClientFormLinkResponse.parse({ ...linkSummary(row), token }));
}));

router.delete("/clients/:id/form-links/:linkId", portalHandler(async (req, res) => {
  const linkId = portalId(req.params.linkId);
  res.json(RevokeClientFormLinkResponse.parse(await db.transaction(async (t) => {
    const { clientId } = await managerScope(t, req, true);
    const [row] = await t.select().from(links).where(and(eq(links.id, linkId), eq(links.clientId, clientId))).for("update");
    if (!row) throw new PortalError(404, "Link not found.");
    if (row.revokedAt) return linkSummary(row);
    const [updated] = await t.update(links).set({ revokedAt: new Date() }).where(eq(links.id, row.id)).returning();
    return linkSummary(updated);
  })));
}));

export default router;
