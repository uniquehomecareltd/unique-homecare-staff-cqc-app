import { useEffect, useMemo, useState } from "react";
import type { PersonnelItem, PersonnelFormEntry, PersonnelFormTemplate, PersonnelFormField } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import { ChevronDown, ClipboardList, Lock, FileClock } from "lucide-react";
import { useHr, useHrCommand, ErrorLine, NativeSelect, fmtDate } from "./core";

export const FORM_LOCKED = new Set(["awaiting_verification", "verified", "not_applicable"]);
const ACK_CATEGORIES = new Set(["policy", "contract"]);
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function findTemplate(templates: PersonnelFormTemplate[] | undefined, category: string) {
  return templates?.find((t) => t.category === category) ?? null;
}
export const latestSubmission = (item: PersonnelItem): PersonnelFormEntry | null => item.formSubmissions?.length ? item.formSubmissions[item.formSubmissions.length - 1] : null;

/** Fields whose "Yes" answer is required before an acknowledgement can be given. */
export const isOrgQuestion = (f: PersonnelFormField) => f.key.startsWith("org_");
const isUnderstandingField = (f: PersonnelFormField) => !isOrgQuestion(f) && f.kind === "select" && f.options.includes("Yes") && /read|understood|understand/i.test(f.label + " " + f.key);

function seed(item: PersonnelItem, tpl: PersonnelFormTemplate): { answers: Record<string, string>; declaration: boolean; source: "draft" | "submission" | "blank"; dropped: boolean } {
  const from = item.formDraft && item.formDraft.template.category === tpl.category ? { e: item.formDraft, s: "draft" as const }
    : (() => { const l = latestSubmission(item); return l && l.template.category === tpl.category ? { e: l, s: "submission" as const } : null; })();
  const answers: Record<string, string> = {};
  for (const f of tpl.fields) answers[f.key] = "";
  const otherCat = !!(item.formDraft && item.formDraft.template.category !== tpl.category);
  if (!from) return { answers, declaration: false, source: "blank", dropped: otherCat };
  let dropped = otherCat;
  for (const [k, v] of Object.entries(from.e.answers)) {
    const f = tpl.fields.find((x) => x.key === k);
    if (!f) { if (v) dropped = true; continue; }
    if (f.kind === "select" && v && !f.options.includes(v)) { dropped = true; continue; }
    answers[k] = v;
  }
  return { answers, declaration: from.s === "draft" ? from.e.declaration : false, source: from.s, dropped };
}

function validate(tpl: PersonnelFormTemplate, a: Record<string, string>) {
  const errs: Record<string, string> = {};
  for (const f of tpl.fields) {
    const v = (a[f.key] ?? "").trim();
    if (!v) { if (f.required) errs[f.key] = "Required before submitting."; continue; }
    if (f.kind === "email" && !EMAIL.test(v)) errs[f.key] = "Enter a valid email address.";
    if (f.kind === "date" && (!/^\d{4}-\d{2}-\d{2}$/.test(v) || isNaN(new Date(v).getTime()))) errs[f.key] = "Enter a valid date.";
    if (f.kind === "select" && !f.options.includes(v)) errs[f.key] = "Choose one of the listed options.";
  }
  return errs;
}

export function formState(item: PersonnelItem, isOwner: boolean): { label: string; cls: string } {
  if (item.status === "verified") return { label: "Verified by manager", cls: "bg-emerald-50 text-emerald-800 border-emerald-200" };
  if (item.status === "not_applicable") return { label: "Not applicable", cls: "bg-muted text-muted-foreground border-border" };
  if (isOwner && item.formDraft) return { label: "Private draft", cls: "bg-amber-50 text-amber-900 border-amber-200" };
  const sub = latestSubmission(item);
  if (sub && item.status === "awaiting_verification") return { label: "Submitted — awaiting check", cls: "bg-indigo-50 text-indigo-800 border-indigo-200" };
  if (sub && item.status === "requested") return { label: "Correction requested", cls: "bg-rose-50 text-rose-800 border-rose-200" };
  if (sub) return { label: "Submitted", cls: "bg-sky-50 text-sky-800 border-sky-200" };
  return { label: "Not started", cls: "bg-muted text-muted-foreground border-border" };
}

/** A saved draft started on an earlier version of the form; it stays on that version until the person switches. */
function pinnedDraftTemplate(item: PersonnelItem, latest: PersonnelFormTemplate) {
  const t = item.formDraft?.template;
  return t && t.category === latest.category && t.version !== latest.version ? t : null;
}

export function StructuredForm({ item, template, isOwner }: { item: PersonnelItem; template: PersonnelFormTemplate; isOwner: boolean }) {
  const editable = isOwner && !item.archived && !FORM_LOCKED.has(item.status);
  const st = formState(item, isOwner);
  const subs = item.formSubmissions ?? [];
  const [open, setOpen] = useState(editable && (item.status === "requested" || !!item.formDraft));
  const reviewNotes = useMemo(() => [...item.history].reverse().find((h) => h.action === "review_item" && h.notes)?.notes ?? "", [item.history]);

  return <section className="rounded-md border border-primary/20 bg-primary/[0.03]" data-testid={`form-structured-${item.id}`} aria-label={`${template.title} form`}>
    <Collapsible open={open} onOpenChange={setOpen}>
      <CollapsibleTrigger className="w-full flex flex-wrap items-center gap-2 p-3 text-left" data-testid={`button-toggle-form-${item.id}`}>
        <ClipboardList className="w-4 h-4 text-primary shrink-0" />
        <span className="flex-1 min-w-0"><span className="block font-medium">{template.title}</span>
          <span className="block text-xs text-muted-foreground">{template.fields.length} questions · form v{template.version}{subs.length ? ` · ${subs.length} submitted cop${subs.length === 1 ? "y" : "ies"}` : ""}</span></span>
        <span className={cn("rounded-full border px-2.5 py-0.5 text-xs font-medium", st.cls)} data-testid={`status-form-${item.id}`}>{st.label}</span>
        <ChevronDown className={cn("w-4 h-4 transition-transform", open && "rotate-180")} />
      </CollapsibleTrigger>
      <CollapsibleContent forceMount className="border-t p-3 space-y-4 data-[state=closed]:hidden">
        {reviewNotes && item.status === "requested" && <div className="rounded-md border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900" data-testid={`text-review-notes-${item.id}`}><p className="font-medium mb-0.5">Manager's note</p><p className="whitespace-pre-wrap">{reviewNotes}</p></div>}
        {template.description && <p className="text-xs text-muted-foreground whitespace-pre-wrap">{template.description}</p>}
        {editable ? <FormEditor key={`${item.id}-${template.category}`} item={item} latest={template} />
          : isOwner && !item.archived ? <p className="flex gap-2 text-xs text-muted-foreground"><Lock className="w-3.5 h-3.5 mt-0.5 shrink-0" />{item.status === "awaiting_verification" ? "Submitted and read-only while a manager checks it. Your manager can reopen it if something needs correcting." : "This form is closed for editing."}</p>
          : !isOwner && !subs.length ? <p className="text-xs text-muted-foreground">Nothing submitted yet. Drafts stay private to the person until they submit. Managers cannot complete this form on their behalf.</p> : null}
        <SubmissionList item={item} entries={subs} />
      </CollapsibleContent>
    </Collapsible>
  </section>;
}

function FormEditor({ item, latest }: { item: PersonnelItem; latest: PersonnelFormTemplate }) {
  const { toast } = useToast();
  const { refresh } = useHr();
  const cmd = useHrCommand();
  // The version on screen only changes when the person chooses to switch, never on a background refresh.
  const [template, setTemplate] = useState(() => pinnedDraftTemplate(item, latest) ?? latest);
  const init = useMemo(() => seed(item, template), []); // eslint-disable-line react-hooks/exhaustive-deps
  const [answers, setAnswers] = useState(init.answers);
  const [declaration, setDeclaration] = useState(init.declaration);
  const [ack, setAck] = useState(false);
  const [base, setBase] = useState(item.revision);
  const [dirty, setDirty] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [confirm, setConfirm] = useState(false);
  const [step, setStep] = useState(0);

  const needsAck = ACK_CATEGORIES.has(item.category) || !!item.policyVersion.trim();
  const ackReady = !!item.instructions.trim() && !!item.policyVersion.trim();
  const understanding = template.fields.filter(isUnderstandingField);
  const understood = understanding.every((f) => answers[f.key] === "Yes");
  const filled = template.fields.filter((f) => (answers[f.key] ?? "").trim()).length;
  const remoteChanged = item.revision !== base;

  useEffect(() => {
    if (!dirty) return;
    const h = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ""; };
    const navigation = (e: MouseEvent) => {
      const link = e.target instanceof Element ? e.target.closest("a[href]") : null;
      if (link && !window.confirm("You have unsaved form answers. Leave without saving?")) {
        e.preventDefault(); e.stopImmediatePropagation();
      }
    };
    window.addEventListener("beforeunload", h);
    document.addEventListener("click", navigation, true);
    return () => { window.removeEventListener("beforeunload", h); document.removeEventListener("click", navigation, true); };
  }, [dirty]);

  // Short sections so long forms stay navigable on mobile.
  const pages = useMemo(() => { const out: PersonnelFormField[][] = []; for (let i = 0; i < template.fields.length; i += 5) out.push(template.fields.slice(i, i + 5)); return out.length ? out : [[]]; }, [template.fields]);
  const cur = Math.min(step, pages.length - 1);

  function set(k: string, v: string) { setAnswers((a) => ({ ...a, [k]: v })); setDirty(true); if (errors[k]) setErrors((e) => { const n = { ...e }; delete n[k]; return n; }); if (understanding.some((f) => f.key === k) && v !== "Yes") setAck(false); }

  async function send(submit: boolean) {
    const r = await cmd.exec({ action: submit ? "submit_form" : "save_form", id: item.id, revision: base, formAnswers: answers, formTemplateVersion: template.version, formDeclaration: declaration, acknowledgedVersion: needsAck && ack ? item.policyVersion : "" });
    setConfirm(false);
    if (!r) return;
    const next = r.workspace.items.find((i) => i.id === item.id);
    if (next) setBase(next.revision);
    setDirty(false);
    toast({ title: submit ? "Submitted for checking" : "Private draft saved", description: submit ? "A manager still needs to check it. Submitting is not verification." : "Only you can see this draft." });
  }
  const outdated = template.version !== latest.version;
  const draftVersion = item.formDraft?.template.category === template.category ? item.formDraft.template.version : null;
  function switchVersion() {
    const next: Record<string, string> = {};
    for (const f of latest.fields) {
      const v = answers[f.key] ?? "";
      next[f.key] = f.kind === "select" && v && !f.options.includes(v) ? "" : v;
    }
    setTemplate(latest); setAnswers(next); setErrors({}); setStep(0); setDirty(true); cmd.clearError();
  }
  function trySubmit() {
    const e = validate(template, answers);
    setErrors(e);
    const firstBad = template.fields.findIndex((f) => e[f.key]);
    if (firstBad >= 0) { setStep(Math.floor(firstBad / 5)); return; }
    setConfirm(true);
  }
  function reload() {
    const t = pinnedDraftTemplate(item, latest) ?? latest;
    const s = seed(item, t);
    setTemplate(t); setAnswers(s.answers); setStep(0); setDeclaration(s.declaration); setAck(false); setBase(item.revision); setDirty(false); setErrors({}); cmd.clearError(); refresh();
  }

  const errCount = Object.keys(errors).length;
  const blockReason = !declaration ? "Tick the declaration to submit." : needsAck && !ackReady ? "Your manager has not yet supplied the document text and version. Save your answers as a draft and ask them." : needsAck && !understood ? "You have not confirmed you understood it. Save as draft and ask your manager for clarification before submitting." : needsAck && !ack ? "Confirm the acknowledgement to submit." : "";

  return <div className="space-y-4">
    {outdated && <div className="rounded-md border border-sky-200 bg-sky-50 p-3 text-xs text-sky-900 space-y-2" role="status" data-testid={`text-form-version-pinned-${item.id}`}>
      {draftVersion === template.version
        ? <p>Your organisation has updated this form to version {latest.version} since you started. Your saved draft stays on version {template.version} until you choose to switch — nothing has been changed for you.</p>
        : <p>Your organisation updated this form to version {latest.version} while you had it open. Your answers are still here; switch to the updated form before saving or submitting.</p>}
      <Button type="button" size="sm" variant="outline" disabled={cmd.busy} onClick={switchVersion} data-testid={`button-switch-form-version-${item.id}`}>Switch to the updated form</Button>
    </div>}
    {init.source === "submission" && <p className="text-xs text-muted-foreground">Started from your last submitted copy. Changes are private until you submit again.</p>}
    {init.dropped && <p className="text-xs text-amber-800" role="status">This item's form has changed since you last worked on it. Answers that do not fit the current form were not carried over; your earlier copies remain below.</p>}

    <div className="space-y-1.5">
      <div className="flex justify-between text-xs text-muted-foreground"><span data-testid={`text-form-progress-${item.id}`}>{filled} of {template.fields.length} answered</span>{dirty && <span className="text-amber-800">Unsaved changes</span>}</div>
      <div className="h-1.5 rounded-full bg-muted overflow-hidden" aria-hidden><div className="h-full bg-primary origin-left transition-transform" style={{ transform: `scaleX(${template.fields.length ? filled / template.fields.length : 0})` }} /></div>
    </div>

    {pages.length > 1 && <nav aria-label="Form sections" className="flex flex-wrap gap-1.5">
      {pages.map((p, i) => { const bad = p.some((f) => errors[f.key]); return <button key={i} type="button" onClick={() => setStep(i)} aria-current={i === cur ? "step" : undefined} data-testid={`button-form-section-${item.id}-${i}`}
        className={cn("rounded-full border px-3 py-1 text-xs", i === cur ? "bg-primary text-primary-foreground border-primary" : "bg-background hover:bg-muted", bad && i !== cur && "border-destructive text-destructive")}>Part {i + 1}</button>; })}
    </nav>}

    <fieldset disabled={cmd.busy} className="space-y-4 disabled:opacity-70">
      {pages[cur].map((f) => <FieldInput key={f.key} itemId={item.id} field={f} value={answers[f.key] ?? ""} error={errors[f.key]} onChange={(v) => set(f.key, v)} />)}
    </fieldset>
    {pages.length > 1 && <div className="flex justify-between">
      <Button type="button" size="sm" variant="ghost" disabled={cur === 0} onClick={() => setStep(cur - 1)}>Previous part</Button>
      <Button type="button" size="sm" variant="ghost" disabled={cur === pages.length - 1} onClick={() => setStep(cur + 1)}>Next part</Button>
    </div>}

    {needsAck && <div className="rounded-md border bg-background p-3 space-y-2 text-xs">
      {ackReady ? <>
        <p className="font-medium">Document to acknowledge · version {item.policyVersion}</p>
        <p className="whitespace-pre-wrap text-muted-foreground max-h-48 overflow-y-auto">{item.instructions}</p>
        <label className="flex gap-2 items-start text-sm"><Checkbox disabled={cmd.busy || !understood} checked={ack} onCheckedChange={(v) => { setAck(v === true); setDirty(true); }} data-testid={`checkbox-form-ack-${item.id}`} />
          <span>I have read and understood version <strong>{item.policyVersion}</strong>.</span></label>
        {!understood && <p className="text-amber-800">Answer "Yes" to the understanding questions before acknowledging. If you are unsure, save a draft and ask your manager.</p>}
      </> : <p className="text-amber-800">Your manager has not supplied the document text and version yet, so this cannot be acknowledged. You can still save a draft.</p>}
    </div>}

    <label className="flex gap-2 items-start text-sm"><Checkbox disabled={cmd.busy} checked={declaration} onCheckedChange={(v) => { setDeclaration(v === true); setDirty(true); }} data-testid={`checkbox-form-declaration-${item.id}`} />
      <span>The information I have given is true and complete to the best of my knowledge.</span></label>

    {remoteChanged && dirty && <p className="text-xs text-amber-800">This record changed elsewhere. Saving will be refused until you reload.</p>}
    {errCount > 0 && <p role="alert" className="text-xs text-destructive">{errCount} answer{errCount === 1 ? "" : "s"} need attention before submitting.</p>}
    <ErrorLine error={cmd.error} onReload={cmd.conflict ? reload : undefined} />
    <div className="flex flex-wrap items-center gap-2">
      <Button size="sm" variant="outline" disabled={cmd.busy || !dirty} onClick={() => void send(false)} data-testid={`button-save-form-${item.id}`}>{cmd.busy ? "Saving…" : "Save private draft"}</Button>
      <Button size="sm" disabled={cmd.busy || !!blockReason} onClick={trySubmit} data-testid={`button-submit-form-${item.id}`}>Submit for checking</Button>
      {blockReason && <span className="text-xs text-muted-foreground">{blockReason}</span>}
    </div>

    <Dialog open={confirm} onOpenChange={(o) => !cmd.busy && setConfirm(o)}>
      <DialogContent><DialogHeader><DialogTitle>Submit "{template.title}"?</DialogTitle>
        <DialogDescription>A copy is kept exactly as sent and becomes read-only. Your manager will check it — submitting does not mean it is verified.</DialogDescription></DialogHeader>
        <ErrorLine error={cmd.error} />
        <DialogFooter><Button variant="outline" onClick={() => setConfirm(false)} disabled={cmd.busy}>Keep editing</Button>
          <Button onClick={() => void send(true)} disabled={cmd.busy} data-testid={`button-confirm-submit-form-${item.id}`}>{cmd.busy ? "Submitting…" : "Submit"}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  </div>;
}

export function FieldInput({ itemId, field: f, value, error, onChange, disabled }: { itemId: number | string; field: PersonnelFormField; value: string; error?: string; onChange: (v: string) => void; disabled?: boolean }) {
  const id = `form-${itemId}-${f.key}`;
  const desc = [f.hint && `${id}-hint`, error && `${id}-err`].filter(Boolean).join(" ") || undefined;
  const common = { id, value, "aria-invalid": !!error, "aria-describedby": desc, "aria-required": f.required, "data-testid": `input-form-${itemId}-${f.key}`, disabled };
  return <div className="space-y-1.5">
    <Label htmlFor={id}>{f.label}{isOrgQuestion(f) && <span className="ml-1.5 rounded border px-1 py-px text-[10px] font-normal text-muted-foreground align-middle">Organisation question</span>}{f.required ? <span className="text-destructive" aria-hidden> *</span> : <span className="text-muted-foreground font-normal"> (optional)</span>}</Label>
    {f.hint && <p id={`${id}-hint`} className="text-xs text-muted-foreground">{f.hint}</p>}
    {f.kind === "textarea" ? <Textarea {...common} rows={3} maxLength={4000} onChange={(e) => onChange(e.target.value)} />
      : f.kind === "select" ? <NativeSelect {...common} onChange={(e) => onChange(e.target.value)}><option value="">Choose…</option>{f.options.map((o) => <option key={o} value={o}>{o}</option>)}</NativeSelect>
      : <Input {...common} type={f.kind} maxLength={1000} inputMode={f.kind === "tel" ? "tel" : undefined} autoComplete={f.kind === "email" ? "email" : f.kind === "tel" ? "tel" : undefined} onChange={(e) => onChange(e.target.value)} />}
    {error && <p id={`${id}-err`} className="text-xs text-destructive">{error}</p>}
  </div>;
}

function SubmissionList({ item, entries }: { item: PersonnelItem; entries: PersonnelFormEntry[] }) {
  if (!entries.length) return null;
  return <div className="space-y-2">
    <p className="text-xs font-medium text-muted-foreground flex items-center gap-1"><FileClock className="w-3.5 h-3.5" />Submitted copies (unverified unless marked verified above)</p>
    {[...entries].reverse().map((e, i) => <Collapsible key={i} defaultOpen={i === 0}>
      <div className="rounded-md border bg-background">
        <CollapsibleTrigger className="w-full flex items-center justify-between gap-2 p-2.5 text-left text-xs" data-testid={`button-toggle-submission-${item.id}-${i}`}>
          <span><span className="font-medium">{e.template.title}</span> · v{e.template.version} · submitted {e.submittedAt ? new Date(e.submittedAt).toLocaleString("en-GB") : fmtDate(null)}{i === 0 && " · latest"}</span>
          <ChevronDown className="w-3.5 h-3.5 shrink-0" />
        </CollapsibleTrigger>
        <CollapsibleContent className="border-t p-3 space-y-3 text-sm">
          {e.policyVersion && <p className="text-xs text-muted-foreground">Acknowledged document version {e.policyVersion}</p>}
          {e.instructions && <details className="text-xs"><summary className="cursor-pointer text-muted-foreground">Instructions shown at the time</summary><p className="mt-1 whitespace-pre-wrap">{e.instructions}</p></details>}
          <dl className="grid sm:grid-cols-[minmax(0,14rem)_1fr] gap-x-4 gap-y-2">
            {e.template.fields.map((f) => <div key={f.key} className="contents"><dt className="text-xs text-muted-foreground">{f.label}</dt><dd className="whitespace-pre-wrap break-words">{e.answers[f.key] || <span className="text-muted-foreground">—</span>}</dd></div>)}
          </dl>
          <p className="text-xs text-muted-foreground">Declaration {e.declaration ? "confirmed" : "not confirmed"} by the person.</p>
        </CollapsibleContent>
      </div>
    </Collapsible>)}
  </div>;
}
