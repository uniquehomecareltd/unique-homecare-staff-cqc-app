import { Router, type Request } from "express";
import { and, eq } from "drizzle-orm";
import { db, clientFormLinksTable as links, clientFormsTable as forms, clientsTable, type ClientFormHistory } from "@workspace/db";
import {
  GetSharedClientFormPackResponse, GetSharedClientFormResponse, SubmitSharedClientFormBody, SubmitSharedClientFormResponse,
} from "@workspace/api-zod";
import { portalHandler, PortalError, type PortalTx } from "../lib/portalAccess";
import { hashFormLinkToken, linkForms } from "../lib/clientFormLinks";
import { clientFormTemplate } from "../lib/clientFormTemplates";
import { prepareClientFormAnswers } from "./client-forms";

// Public fill-in-and-sign links. A token identifies one client and the forms a
// manager chose; it never grants access to anything else. Each form can be sent
// back once and returns to managers as a draft for checking.
const router = Router();
const GONE = "This link has expired or been cancelled. Contact Unique Homecare for a new link.";
type Link = typeof links.$inferSelect;

async function openLink(t: PortalTx, req: Request, lock: boolean) {
  const token = typeof req.params.token === "string" ? req.params.token : "";
  if (!/^[A-Za-z0-9_-]{40,60}$/.test(token)) throw new PortalError(404, GONE);
  const q = t.select().from(links).where(eq(links.tokenHash, hashFormLinkToken(token)));
  const [link] = lock ? await q.for("update") : await q;
  if (!link || link.revokedAt || link.expiresAt <= new Date()) throw new PortalError(404, GONE);
  const cq = t.select({ id: clientsTable.id, name: clientsTable.name }).from(clientsTable).where(eq(clientsTable.id, link.clientId));
  const [client] = lock ? await cq.for("update") : await cq;
  if (!client) throw new PortalError(404, GONE);
  return { link, client };
}

async function openForm(t: PortalTx, req: Request, lock: boolean) {
  const opened = await openLink(t, req, lock);
  const key = typeof req.params.formKey === "string" ? req.params.formKey : "";
  const tpl = opened.link.formKeys.includes(key) ? clientFormTemplate(key) : undefined;
  if (!tpl) throw new PortalError(404, "This form is not included in your link.");
  const fq = t.select().from(forms).where(and(eq(forms.clientId, opened.client.id), eq(forms.formKey, tpl.key)));
  const [row] = lock ? await fq.for("update") : await fq;
  return { ...opened, tpl, row };
}

function view(o: Awaited<ReturnType<typeof openForm>>) {
  const { link, tpl, client, row } = o;
  const sub = link.submissions[tpl.key];
  return {
    clientName: client.name, recipientName: link.recipientName, expiresAt: link.expiresAt.toISOString(),
    revision: row?.revision ?? 0, submitted: !!sub, submittedAt: sub?.at ?? null, template: tpl,
    answers: row?.answers ?? Object.fromEntries(tpl.sections.flatMap((s) => s.fields).filter((f) => f.default).map((f) => [f.key, f.default])),
  };
}
const touch = (t: PortalTx, link: Link) => t.update(links).set({ lastOpenedAt: new Date() }).where(eq(links.id, link.id));

router.get("/shared-client-forms/:token", portalHandler(async (req, res) => {
  res.json(GetSharedClientFormPackResponse.parse(await db.transaction(async (t) => {
    const { link, client } = await openLink(t, req, false);
    await touch(t, link);
    return { clientName: client.name, recipientName: link.recipientName, expiresAt: link.expiresAt.toISOString(), forms: linkForms(link) };
  })));
}));

router.get("/shared-client-forms/:token/:formKey", portalHandler(async (req, res) => {
  res.json(GetSharedClientFormResponse.parse(await db.transaction(async (t) => {
    const opened = await openForm(t, req, false);
    await touch(t, opened.link);
    return view(opened);
  })));
}));

router.post("/shared-client-forms/:token/:formKey", portalHandler(async (req, res) => {
  const parsed = SubmitSharedClientFormBody.strict().safeParse(req.body);
  if (!parsed.success || !parsed.data.submittedByName.trim()) throw new PortalError(400, "Enter your name and check the form answers, then try again.");
  const data = parsed.data;
  res.json(SubmitSharedClientFormResponse.parse(await db.transaction(async (t) => {
    const opened = await openForm(t, req, true);
    const { link, tpl, client, row: current } = opened;
    if (link.submissions[tpl.key]) throw new PortalError(409, "This form has already been sent back through this link. Contact the office if something needs changing.");
    if (data.templateVersion !== tpl.version || (current?.revision ?? 0) !== data.revision)
      throw new PortalError(409, "The office updated this form while you had it open. Reload the page to see the latest version; your answers were not sent.");
    const answers = prepareClientFormAnswers(tpl, data.answers, false);
    const now = new Date();
    const by = data.submittedByName.trim().slice(0, 200);
    const entry: ClientFormHistory = { at: now.toISOString(), action: "submitted_via_link", actor: `${by} (shared link)`,
      notes: `Sent back through the link shared with ${link.recipientName}. Check the answers, then mark complete.` };
    const values = { templateVersion: tpl.version, answers, status: "draft" as const, updatedBy: null,
      updatedByName: `${by} (shared link)`, updatedAt: now, completedByName: null, completedAt: null };
    const [row] = current
      ? await t.update(forms).set({ ...values, revision: current.revision + 1, history: [...current.history, entry].slice(-200) })
        .where(eq(forms.id, current.id)).returning()
      : await t.insert(forms).values({ ...values, clientId: client.id, formKey: tpl.key, revision: 1, history: [entry] }).returning();
    const [updatedLink] = await t.update(links)
      .set({ submissions: { ...link.submissions, [tpl.key]: { at: now.toISOString(), by } } })
      .where(eq(links.id, link.id)).returning();
    return view({ link: updatedLink, tpl, client, row });
  })));
}));

export default router;
