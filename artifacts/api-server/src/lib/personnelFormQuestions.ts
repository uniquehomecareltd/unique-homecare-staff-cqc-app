import { createHash } from "node:crypto";
import { and, desc, eq } from "drizzle-orm";
import { personnelFormVersionsTable as versions, personnelItemsTable as items,
  type PersonnelFormField as Field, type PersonnelFormTemplate as Template } from "@workspace/db";
import { CUSTOM_KEY_PREFIX, formTemplateFor, personnelFormTemplates, withCustomFields } from "./personnelFormTemplates";
import { PortalError, requireValue, type PortalTx } from "./portalAccess";

export const MAX_CUSTOM_QUESTIONS = 15;
const KINDS: Field["kind"][] = ["text", "textarea", "date", "email", "tel", "select"];
const LOCKED = ["awaiting_verification", "verified", "not_applicable"];

/**
 * General HR paperwork must not collect health information; that belongs only in the separate
 * confidential health questionnaire. Common non-medical phrases are removed before matching.
 */
const HEALTH_SAFE_PHRASES = /\bhealth\s*(?:and|&)\s*(?:safety|social care)\b/gi;
const HEALTH_TERMS = new RegExp("\\b(" + [
  "health", "healthy", "medical(?:ly)?", "illness(?:es)?", "ill[- ]health", "unwell", "sick(?:ness)?", "disab(?:led|ility|ilities)",
  "diagnos\\w*", "impairments?", "pregnan\\w*", "mental", "psychiatric", "psychological", "allerg\\w*", "gp", "doctors?",
  "hospital\\w*", "symptoms?", "vaccin\\w*", "immuni[sz]\\w*", "covid(?:-19)?", "infections?", "infectious", "injur\\w*",
  "hiv", "hepatitis", "blood", "prescri\\w*", "surgery", "therap(?:y|ies|ist)", "disorders?", "conditions? you have",
  "fit(?:ness)? (?:for|to) work", "long[- ]term conditions?", "medicines?", "medications?", "drugs?", "tablets?",
  "wellbeing", "well-being", "occupational", "absence due to", "chronic", "seizures?", "epilep\\w*", "diabet\\w*", "asthma",
  "cancer", "dyslexi\\w*", "neurodiver\\w*", "autis\\w*", "adhd", "anxiety", "depress\\w*", "stress", "counselling",
].join("|") + ")\\b", "i");
export function healthTermIn(text: string) {
  return HEALTH_TERMS.exec(text.replace(HEALTH_SAFE_PHRASES, " "))?.[1] ?? null;
}

export type CustomQuestionInput = { key?: string; label: string; kind: string; required: boolean; hint?: string; options?: string[] };

/** Server-side validation of a proposed question list. Returns normalised fields; new questions have no key yet. */
export function normaliseCustomQuestions(base: Template, current: Field[], input: CustomQuestionInput[] | undefined) {
  requireValue(Array.isArray(input), "Send the list of organisation questions.");
  if (input.length > MAX_CUSTOM_QUESTIONS) throw new PortalError(400, `A form can have at most ${MAX_CUSTOM_QUESTIONS} organisation questions.`);
  const labels = new Set(base.fields.map(f => f.label.trim().toLowerCase()));
  const keys = new Set<string>();
  return input.map((q, i): Field => {
    const n = i + 1;
    const label = (q.label ?? "").trim().replace(/\s+/g, " ");
    requireValue(label, `Enter the wording for question ${n}.`);
    requireValue(label.length <= 200, `Shorten question ${n} to 200 characters or fewer.`);
    requireValue(!labels.has(label.toLowerCase()), `Question ${n} repeats an existing question on this form.`);
    labels.add(label.toLowerCase());
    requireValue(KINDS.includes(q.kind as Field["kind"]), `Choose an answer type for question ${n}.`);
    const kind = q.kind as Field["kind"];
    const hint = (q.hint ?? "").trim();
    requireValue(hint.length <= 500, `Shorten the help text for question ${n}.`);
    let options: string[] = [];
    if (kind === "select") {
      options = (q.options ?? []).map(o => (typeof o === "string" ? o.trim() : ""));
      requireValue(options.length >= 2 && options.length <= 20, `Give question ${n} between 2 and 20 choices.`);
      requireValue(options.every(o => o && o.length <= 100), `Every choice for question ${n} needs wording of 100 characters or fewer.`);
      requireValue(new Set(options.map(o => o.toLowerCase())).size === options.length, `Question ${n} has a repeated choice.`);
    }
    for (const text of [label, hint, ...options]) {
      const term = healthTermIn(text);
      if (term) throw new PortalError(400, `Question ${n} mentions "${term}". Health or medical questions cannot be added to general HR paperwork; they belong only in the confidential health questionnaire. Reword the question or remove it.`);
    }
    let key = "";
    if (q.key !== undefined && q.key !== "") {
      const existing = current.find(f => f.key === q.key);
      requireValue(existing, `Question ${n} no longer exists on the current form. Reload and try again.`);
      requireValue(!keys.has(q.key), `Question ${n} is listed twice.`);
      // A different answer type is a different question; it gets a fresh key so old answers never get reinterpreted.
      if (existing.kind === kind) key = q.key;
    }
    if (key) keys.add(key);
    return { key, label, kind, required: q.required === true, hint, options };
  });
}

type Version = typeof versions.$inferSelect;
async function latestVersion(tx: PortalTx, category: string): Promise<Version | null> {
  const [row] = await tx.select().from(versions).where(eq(versions.category, category)).orderBy(desc(versions.version)).limit(1);
  return row ?? null;
}
const effective = (base: Template, row: Version | null) => row ? withCustomFields(base, row.customFields, row.version) : base;

export async function currentFormTemplate(tx: PortalTx, category: string) {
  const base = formTemplateFor(category);
  return base ? effective(base, await latestVersion(tx, category)) : undefined;
}
export async function currentFormTemplates(tx: PortalTx) {
  const rows = await tx.selectDistinctOn([versions.category]).from(versions).orderBy(versions.category, desc(versions.version));
  return personnelFormTemplates.map(t => effective(t, rows.find(r => r.category === t.category) ?? null));
}

const digestOf = (category: string, version: number, fields: Field[]) =>
  createHash("sha256").update(JSON.stringify([category, version, fields.map(f => [f.key, f.label, f.kind, f.required, f.hint, f.options])])).digest("hex");

async function plan(tx: PortalTx, category: string | undefined, expectedVersion: number | undefined, input: CustomQuestionInput[] | undefined) {
  const base = category ? formTemplateFor(category) : undefined;
  requireValue(base && category, "Choose a form.");
  const row = await latestVersion(tx, category);
  const current = effective(base, row);
  if (expectedVersion !== current.version)
    throw new PortalError(409, "Someone else changed this form's questions. Reload to see the latest version before making changes.");
  const currentCustom = row?.customFields ?? [];
  const proposed = normaliseCustomQuestions(base, currentCustom, input);
  return { base, row, current, currentCustom, proposed, digest: digestOf(category, current.version, proposed) };
}

export async function previewFormQuestions(tx: PortalTx, category: string | undefined, expectedVersion: number | undefined, input: CustomQuestionInput[] | undefined) {
  const p = await plan(tx, category, expectedVersion, input);
  const kept = new Set(p.proposed.map(f => f.key).filter(Boolean));
  const added = p.proposed.filter(f => !f.key).map(f => f.label);
  const changed = p.proposed.filter(f => {
    const old = p.currentCustom.find(c => c.key === f.key);
    return old && JSON.stringify([old.label, old.required, old.hint, old.options]) !== JSON.stringify([f.label, f.required, f.hint, f.options]);
  }).map(f => f.label);
  const removed = p.currentCustom.filter(f => !kept.has(f.key)).map(f => f.label);
  const rows = await tx.select({ status: items.status, formDraft: items.formDraft, formSubmissions: items.formSubmissions })
    .from(items).where(and(eq(items.category, p.base.category), eq(items.archived, false)));
  const nextVersion = p.current.version + 1;
  let n = p.row?.nextKey ?? 1;
  const template = withCustomFields(p.base, p.proposed.map(f => f.key ? f : { ...f, key: `${CUSTOM_KEY_PREFIX}${n++}` }), nextVersion);
  return {
    category: p.base.category, currentVersion: p.current.version, template, added, changed, removed,
    inProgressDrafts: rows.filter(r => r.formDraft).length,
    openForms: rows.filter(r => !r.formDraft && !LOCKED.includes(r.status)).length,
    submittedCopies: rows.reduce((sum, r) => sum + r.formSubmissions.length, 0),
    digest: p.digest,
  };
}

export async function applyFormQuestions(tx: PortalTx, actor: { userId: string | null; name: string }, category: string | undefined,
  expectedVersion: number | undefined, input: CustomQuestionInput[] | undefined, previewDigest: string | undefined) {
  const p = await plan(tx, category, expectedVersion, input);
  if (!previewDigest || previewDigest !== p.digest)
    throw new PortalError(409, "Preview these exact changes before applying them.");
  const changed = JSON.stringify(p.proposed) !== JSON.stringify(p.currentCustom);
  requireValue(changed, "There are no changes to apply.");
  let nextKey = p.row?.nextKey ?? 1;
  const customFields = p.proposed.map(f => f.key ? f : { ...f, key: `${CUSTOM_KEY_PREFIX}${nextKey++}` });
  await tx.insert(versions).values({ category: p.base.category, version: p.current.version + 1, customFields, nextKey,
    createdBy: actor.userId, createdByName: actor.name });
}
