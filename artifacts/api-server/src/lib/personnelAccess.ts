import { createHash } from "node:crypto";
import type { Request } from "express";
import { and, eq, gt, inArray, isNull, sql } from "drizzle-orm";
import { db, personnelTable as people, personnelItemsTable as items, personnelReferencesTable as references,
  personnelDocumentsTable as documents, usersTable, type PersonnelHistory } from "@workspace/db";
import { GetPersonnelWorkspaceResponse, ExportPersonnelFormsResponse } from "@workspace/api-zod";
import { portalActor, PortalError, publishedPortalUrl, type PortalTx } from "./portalAccess";
import { personnelFormTemplates, formTemplateFor } from "./personnelFormTemplates";
import { currentFormTemplates } from "./personnelFormQuestions";

export const hashPortalToken = (v: string) => createHash("sha256").update(v).digest("hex");
export const personnelCategories = personnelFormTemplates.map(t => t.category);
export type Principal = { manager: boolean; userId: string | null; personId: number | null; name: string; key: string };
export async function principal(tx: PortalTx, req: Request): Promise<Principal> {
  const raw = req.get("X-Portal-Token");
  if (raw !== undefined || req.path.startsWith("/recruitment-access/")) {
    if (!raw || !/^[a-f0-9]{64}$/.test(raw)) throw new PortalError(401, "This invitation is invalid or unavailable. Ask your manager for a fresh invitation.");
    const [person] = await tx.select().from(people).where(and(eq(people.accessHash, hashPortalToken(raw)), gt(people.accessExpiresAt, sql`clock_timestamp()`)));
    if (!person || person.userId || ["withdrawn", "archived", "rejected"].includes(person.stage))
      throw new PortalError(401, "This invitation is expired, revoked or unavailable. Ask your manager for a fresh invitation.");
    return { manager: false, userId: null, personId: person.id, name: person.name, key: `applicant:${person.id}` };
  }
  const actor = await portalActor(tx, req);
  return { manager: actor.role === "admin", userId: actor.id, personId: null,
    name: [actor.firstName, actor.lastName].filter(Boolean).join(" ") || "Staff member", key: `user:${actor.id}` };
}
export async function personnelTransaction<T>(req: Request, work: (tx: PortalTx, p: Principal) => Promise<T>) {
  return db.transaction(async tx => {
    // Small private writes are serialized; no network/scanner work is inside this transaction.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('personnel_workflow'))`);
    return work(tx, await principal(tx, req));
  });
}
export function manager(p: Principal) { if (!p.manager) throw new PortalError(403, "Manager access required."); }
export function history(p: Principal, action: string, notes = ""): PersonnelHistory {
  return { at: new Date().toISOString(), action, actor: p.name, notes };
}
export async function personFor(tx: PortalTx, p: Principal, id: number) {
  const [row] = await tx.select().from(people).where(eq(people.id, id));
  if (!row || (!p.manager && row.id !== p.personId && (!p.userId || row.userId !== p.userId)))
    throw new PortalError(404, "Personnel record not found.");
  return row;
}
export async function itemFor(tx: PortalTx, p: Principal, id: number, write = false) {
  const [item] = await tx.select().from(items).where(eq(items.id, id));
  if (!item) throw new PortalError(404, "Paperwork not found.");
  const person = await personFor(tx, p, item.personId);
  if (!p.manager && !person.userId && item.phase !== "recruitment") throw new PortalError(404, "Paperwork not found.");
  const [account] = write && person.userId ? await tx.select({ archivedAt: usersTable.archivedAt }).from(usersTable).where(eq(usersTable.id, person.userId)) : [];
  if (write && (account?.archivedAt || item.archived || ["withdrawn", "archived", "rejected"].includes(person.stage)))
    throw new PortalError(409, "This record is archived or no longer open.");
  return { item, person };
}
export async function addDefaultItems(tx: PortalTx, personId: number, employee: boolean) {
  const cats = employee ? ["employment_details", "vehicle_details", "vehicle_insurance", "vehicle_mot", "contract", "policy", "emergency_contact", "induction", "training", "competency", "supervision", "appraisal"] :
    ["personal_details", "declarations", "identity", "right_to_work", "dbs", "qualification", "registration", "reference"];
  await tx.insert(items).values(cats.map(category => ({ personId, requestId: `default:${personId}:${category}`,
    title: formTemplateFor(category)?.title ?? category.replaceAll("_", " "), category, phase: employee ? "employment" : "recruitment", status: "missing",
    instructions: category === "dbs" ? "Manager: record the appropriate DBS check, date and verification result. Do not upload a full certificate unless a documented retention reason and date have been agreed." :
      "Manager: confirm whether this applies to the role and provide the required instructions. An upload or response is not verification.",
  }))).onConflictDoNothing({ target: items.requestId });
}
export async function syncEmployees(tx: PortalTx) {
  const employees = await tx.select().from(usersTable).where(and(inArray(usersTable.role, ["staff", "admin"]), isNull(usersTable.archivedAt)));
  for (const user of employees) {
    if (!user.staffCode) continue;
    const [person] = await tx.insert(people).values({ userId: user.id, requestId: `employee:${user.id}`,
      name: [user.firstName, user.lastName].filter(Boolean).join(" ") || user.staffCode,
      email: user.email ?? "", roleApplied: user.role === "admin" ? "Manager" : "Care staff", stage: "employee" })
      .onConflictDoNothing({ target: people.userId }).returning();
    const existing = person ?? (await tx.select().from(people).where(eq(people.userId, user.id)))[0];
    if (existing && existing.stage !== "archived") {
      await addDefaultItems(tx, existing.id, false); await addDefaultItems(tx, existing.id, true);
    }
  }
}
export async function personnelWorkspace(tx: PortalTx, p: Principal) {
  if (p.userId) await syncEmployees(tx);
  const list = await tx.select().from(people).where(p.manager ? undefined : p.personId ? eq(people.id, p.personId) : eq(people.userId, p.userId!));
  for (const person of list) {
    if (!person.userId && !["archived", "withdrawn", "rejected"].includes(person.stage)) await addDefaultItems(tx, person.id, false);
  }
  const linkedIds = list.flatMap(person => person.userId ? [person.userId] : []);
  const accounts = linkedIds.length ? await tx.select({ id: usersTable.id, archivedAt: usersTable.archivedAt })
    .from(usersTable).where(inArray(usersTable.id, linkedIds)) : [];
  const archivedIds = new Set(accounts.filter(a => a.archivedAt).map(a => a.id));
  const ids = list.map(person => person.id);
  const allItems = ids.length ? await tx.select().from(items).where(inArray(items.personId, ids)) : [];
  const visibleItems = allItems.filter(i => p.manager || !!list.find(person => person.id === i.personId)?.userId || i.phase === "recruitment");
  const docs = visibleItems.length ? await tx.select().from(documents).where(inArray(documents.itemId, visibleItems.map(i => i.id))) : [];
  const refs = p.manager && ids.length ? await tx.select().from(references).where(inArray(references.personId, ids)) : [];
  const today = new Date().toISOString().slice(0, 10);
  return GetPersonnelWorkspaceResponse.parse({
    canManage: p.manager, portalUrl: publishedPortalUrl(), categories: personnelCategories, formTemplates: await currentFormTemplates(tx),
    people: list.map(person => ({ ...person,
      stage: person.userId && archivedIds.has(person.userId) ? "archived" : person.stage,
      application: p.manager && person.id !== p.personId && person.userId !== p.userId
        ? [...person.history].reverse().find(e => e.action === "submit_application" && e.snapshot)?.snapshot ?? null
        : person.application,
      interviewNotes: p.manager ? person.interviewNotes : "",
      history: p.manager ? person.history : person.history.filter(e => ["save_application", "submit_application", "withdraw", "corrections_requested"].includes(e.action)),
      inviteExpiresAt: person.accessExpiresAt?.toISOString() ?? null })),
    references: refs.map(r => ({ ...r, expiresAt: r.expiresAt.toISOString(), verifiedAt: r.verifiedAt?.toISOString() ?? null })),
    items: visibleItems.map(item => ({ ...item,
      formDraft: list.some(person => person.id === item.personId &&
        ((!!p.userId && person.userId === p.userId) || person.id === p.personId)) ? item.formDraft : null,
      status: item.status === "verified" && item.expiryDate && item.expiryDate < today ? "expired" : item.status,
      verifiedAt: item.verifiedAt?.toISOString() ?? null,
      documents: docs.filter(d => d.itemId === item.id && d.status !== "removed").map(d => ({ ...d, createdAt: d.createdAt.toISOString() })) })),
  });
}

/**
 * Manager-only copy of explicitly selected submitted online forms for one person.
 * Reads formSubmissions only: never private drafts, referee replies, uploaded files or health questionnaires.
 */
export async function submittedFormExport(tx: PortalTx, p: Principal,
  body: { personId: number; itemIds: number[]; includeEarlierCopies: boolean }) {
  manager(p);
  const person = await personFor(tx, p, body.personId);
  const rows = await tx.select().from(items).where(and(eq(items.personId, person.id), inArray(items.id, body.itemIds)));
  if (rows.length !== body.itemIds.length) throw new PortalError(404, "One or more selected forms are not on this person's file.");
  const empty = rows.filter(r => !r.formSubmissions.length);
  if (empty.length) throw new PortalError(400, `No submitted copy exists yet for: ${empty.map(r => r.title).join(", ")}.`);
  const verifierIds = [...new Set(rows.flatMap(r => r.verifiedBy ? [r.verifiedBy] : []))];
  const verifiers = verifierIds.length ? await tx.select({ id: usersTable.id, firstName: usersTable.firstName, lastName: usersTable.lastName })
    .from(usersTable).where(inArray(usersTable.id, verifierIds)) : [];
  const nameOf = (id: string | null) => {
    if (!id) return null;
    const u = verifiers.find(v => v.id === id);
    return [u?.firstName, u?.lastName].filter(Boolean).join(" ") || "A manager";
  };
  const today = new Date().toISOString().slice(0, 10);
  const ordered = body.itemIds.map(id => rows.find(r => r.id === id)!);
  const generatedAt = new Date();
  await tx.update(people).set({ history: [...person.history, history(p, "export_forms",
    `Downloaded submitted forms${body.includeEarlierCopies ? " (all copies)" : " (latest copies)"}: ${ordered.map(r => r.title).join(", ")}`)] })
    .where(eq(people.id, person.id));
  return ExportPersonnelFormsResponse.parse({
    personId: person.id, personName: person.name, roleApplied: person.roleApplied,
    generatedAt: generatedAt.toISOString(), generatedBy: p.name,
    forms: ordered.map(r => ({
      itemId: r.id, title: r.title, category: r.category, phase: r.phase,
      status: r.status === "verified" && r.expiryDate && r.expiryDate < today ? "expired" : r.status,
      verifiedAt: r.verifiedAt?.toISOString() ?? null, verifiedBy: nameOf(r.verifiedBy),
      expiryDate: r.expiryDate, archived: r.archived, totalSubmissions: r.formSubmissions.length,
      submissions: body.includeEarlierCopies ? r.formSubmissions : r.formSubmissions.slice(-1),
    })),
  });
}
