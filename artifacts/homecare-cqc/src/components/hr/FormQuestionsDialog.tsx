import { useMemo, useState } from "react";
import type { PersonnelCustomQuestion, PersonnelFormQuestionPreview, PersonnelFormTemplate } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { ArrowDown, ArrowUp, Plus, Trash2, ShieldAlert } from "lucide-react";
import { useHr, useHrCommand, ErrorLine, NativeSelect } from "./core";
import { FieldInput, isOrgQuestion } from "./StructuredForm";

const MAX = 15;
const KIND_LABELS: Record<PersonnelCustomQuestion["kind"], string> = {
  text: "Short answer", textarea: "Long answer", date: "Date", email: "Email address", tel: "Telephone number", select: "Choose from a list",
};
type Draft = { key: string; label: string; kind: PersonnelCustomQuestion["kind"]; required: boolean; hint: string; options: string };

const toDrafts = (t: PersonnelFormTemplate | undefined): Draft[] =>
  (t?.fields ?? []).filter(isOrgQuestion).map((f) => ({ key: f.key, label: f.label, kind: f.kind, required: f.required, hint: f.hint, options: f.options.join("\n") }));
const toPayload = (d: Draft[]): PersonnelCustomQuestion[] => d.map((q) => ({
  ...(q.key ? { key: q.key } : {}), label: q.label, kind: q.kind, required: q.required, hint: q.hint,
  options: q.kind === "select" ? q.options.split("\n").map((o) => o.trim()).filter(Boolean) : [],
}));

export function FormQuestionsDialog({ onClose }: { onClose: () => void }) {
  const { ws } = useHr();
  const { toast } = useToast();
  const cmd = useHrCommand();
  const templates = ws.formTemplates ?? [];
  const [category, setCategory] = useState(templates[0]?.category ?? "");
  const latest = templates.find((t) => t.category === category);
  const [startedFrom, setStartedFrom] = useState(latest?.version ?? 0);
  const [drafts, setDrafts] = useState<Draft[]>(() => toDrafts(latest));
  const [dirty, setDirty] = useState(false);
  const [preview, setPreview] = useState<PersonnelFormQuestionPreview | null>(null);
  const [tryAnswers, setTryAnswers] = useState<Record<string, string>>({});
  const builtIn = useMemo(() => latest?.fields.filter((f) => !isOrgQuestion(f)) ?? [], [latest]);
  const changedElsewhere = !!latest && latest.version !== startedFrom;

  function load(cat: string) {
    const t = templates.find((x) => x.category === cat);
    setCategory(cat); setDrafts(toDrafts(t)); setStartedFrom(t?.version ?? 0); setDirty(false); setPreview(null); cmd.clearError();
  }
  function edit(i: number, patch: Partial<Draft>) { setDrafts((d) => d.map((q, j) => (j === i ? { ...q, ...patch } : q))); setDirty(true); }
  function move(i: number, by: number) {
    setDrafts((d) => { const n = [...d]; const [q] = n.splice(i, 1); n.splice(i + by, 0, q); return n; }); setDirty(true);
  }

  async function runPreview() {
    const r = await cmd.exec({ action: "preview_form_questions", category, formTemplateVersion: startedFrom, customQuestions: toPayload(drafts) });
    if (!r?.formPreview) return;
    setPreview(r.formPreview); setTryAnswers({});
  }
  async function apply() {
    if (!preview) return;
    const r = await cmd.exec({ action: "apply_form_questions", category, formTemplateVersion: startedFrom, customQuestions: toPayload(drafts), previewDigest: preview.digest });
    if (!r) return;
    const t = r.workspace.formTemplates?.find((x) => x.category === category);
    toast({ title: `${latest?.title ?? "Form"} updated to version ${t?.version ?? preview.template.version}`, description: "Submitted copies and saved drafts keep the questions they were answered against." });
    setDrafts(toDrafts(t)); setStartedFrom(t?.version ?? 0); setDirty(false); setPreview(null);
  }

  return <Dialog open onOpenChange={(o) => !o && !cmd.busy && onClose()}>
    <DialogContent className="max-w-3xl max-h-[90dvh] overflow-y-auto">
      <DialogHeader><DialogTitle>{preview ? `Preview: ${latest?.title} version ${preview.template.version}` : "Your organisation's form questions"}</DialogTitle>
        <DialogDescription>{preview ? "Check the form and who it affects. Nothing has changed yet." : "Add your own questions after the built-in ones. Each applied change becomes a new form version; past submissions keep the questions they were answered against."}</DialogDescription></DialogHeader>

      {preview ? <PreviewPanel preview={preview} answers={tryAnswers} onAnswer={(k, v) => setTryAnswers((a) => ({ ...a, [k]: v }))} />
        : <div className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="fq-form">Form</Label>
            <NativeSelect id="fq-form" value={category} disabled={cmd.busy}
              onChange={(e) => { if (!dirty || window.confirm("Discard your unapplied question changes?")) load(e.target.value); }} data-testid="select-form-questions-form">
              {templates.map((t) => <option key={t.category} value={t.category}>{t.title} (v{t.version})</option>)}
            </NativeSelect>
          </div>

          <div className="flex gap-2 rounded-md border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
            <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
            <p>Do not ask about health, illness, disability, medication, medicines or sickness here. This includes training questions that use those words, so refer to such courses by their title or code instead. Those questions belong only in the separate confidential health questionnaire, and questions that mention them will be refused.</p>
          </div>

          <details className="rounded-md border bg-muted/30 p-3 text-sm">
            <summary className="cursor-pointer font-medium">Built-in questions ({builtIn.length}) — these cannot be changed</summary>
            <ol className="mt-2 list-decimal pl-5 space-y-0.5 text-muted-foreground">{builtIn.map((f) => <li key={f.key}>{f.label}{f.required ? "" : " (optional)"}</li>)}</ol>
          </details>

          <div className="space-y-3">
            <p className="text-sm font-medium">Your questions ({drafts.length} of {MAX})</p>
            {drafts.length === 0 && <p className="text-sm text-muted-foreground">No organisation questions on this form yet.</p>}
            {drafts.map((q, i) => <fieldset key={i} disabled={cmd.busy} className="rounded-md border p-3 space-y-3" data-testid={`row-form-question-${i}`}>
              <div className="flex items-center justify-between gap-2">
                <legend className="text-xs font-medium text-muted-foreground">Question {builtIn.length + i + 1}{q.key ? "" : " · new"}</legend>
                <div className="flex gap-1">
                  <Button type="button" size="icon" variant="ghost" className="h-7 w-7" aria-label="Move up" disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp className="w-3.5 h-3.5" /></Button>
                  <Button type="button" size="icon" variant="ghost" className="h-7 w-7" aria-label="Move down" disabled={i === drafts.length - 1} onClick={() => move(i, 1)}><ArrowDown className="w-3.5 h-3.5" /></Button>
                  <Button type="button" size="icon" variant="ghost" className="h-7 w-7 text-destructive" aria-label="Remove question" onClick={() => { setDrafts((d) => d.filter((_, j) => j !== i)); setDirty(true); }} data-testid={`button-remove-form-question-${i}`}><Trash2 className="w-3.5 h-3.5" /></Button>
                </div>
              </div>
              <div className="space-y-1.5"><Label htmlFor={`fq-label-${i}`}>Question wording</Label>
                <Input id={`fq-label-${i}`} maxLength={200} value={q.label} onChange={(e) => edit(i, { label: e.target.value })} data-testid={`input-form-question-label-${i}`} /></div>
              <div className="grid sm:grid-cols-2 gap-3">
                <div className="space-y-1.5"><Label htmlFor={`fq-kind-${i}`}>Answer type</Label>
                  <NativeSelect id={`fq-kind-${i}`} value={q.kind} onChange={(e) => edit(i, { kind: e.target.value as Draft["kind"] })} data-testid={`select-form-question-kind-${i}`}>
                    {Object.entries(KIND_LABELS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                  </NativeSelect>
                  {q.key && <p className="text-xs text-muted-foreground">Changing the answer type makes this a new question; earlier answers stay with the old version.</p>}</div>
                <label className="flex items-center gap-2 text-sm sm:pt-7"><Checkbox checked={q.required} onCheckedChange={(v) => edit(i, { required: v === true })} data-testid={`checkbox-form-question-required-${i}`} />Answer required before submitting</label>
              </div>
              {q.kind === "select" && <div className="space-y-1.5"><Label htmlFor={`fq-options-${i}`}>Choices (one per line, 2–20)</Label>
                <Textarea id={`fq-options-${i}`} rows={3} value={q.options} onChange={(e) => edit(i, { options: e.target.value })} data-testid={`input-form-question-options-${i}`} /></div>}
              <div className="space-y-1.5"><Label htmlFor={`fq-hint-${i}`}>Help text (optional)</Label>
                <Input id={`fq-hint-${i}`} maxLength={500} value={q.hint} onChange={(e) => edit(i, { hint: e.target.value })} data-testid={`input-form-question-hint-${i}`} /></div>
            </fieldset>)}
            <Button type="button" variant="outline" size="sm" disabled={cmd.busy || drafts.length >= MAX}
              onClick={() => { setDrafts((d) => [...d, { key: "", label: "", kind: "text", required: false, hint: "", options: "" }]); setDirty(true); }} data-testid="button-add-form-question">
              <Plus className="w-4 h-4 mr-1" />Add a question</Button>
          </div>
          {changedElsewhere && <p className="text-xs text-amber-800" role="status">Someone else has applied version {latest?.version} of this form since you started. Reload it before previewing.</p>}
        </div>}

      <ErrorLine error={cmd.error} onReload={cmd.conflict || changedElsewhere ? () => load(category) : undefined} />
      <DialogFooter className="gap-2">
        {preview ? <>
          <Button variant="outline" disabled={cmd.busy} onClick={() => { setPreview(null); cmd.clearError(); }} data-testid="button-back-form-questions">Back to editing</Button>
          <Button disabled={cmd.busy} onClick={() => void apply()} data-testid="button-apply-form-questions">{cmd.busy ? "Applying…" : `Apply as version ${preview.template.version}`}</Button>
        </> : <>
          <Button variant="outline" disabled={cmd.busy} onClick={() => { if (!dirty || window.confirm("Discard your unapplied question changes?")) onClose(); }}>Close</Button>
          <Button disabled={cmd.busy || !dirty || !category} onClick={() => void runPreview()} data-testid="button-preview-form-questions">{cmd.busy ? "Checking…" : "Preview changes"}</Button>
        </>}
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}

function PreviewPanel({ preview: p, answers, onAnswer }: { preview: PersonnelFormQuestionPreview; answers: Record<string, string>; onAnswer: (k: string, v: string) => void }) {
  const list = (title: string, items: string[], testId: string) => items.length > 0 && <div data-testid={testId}><p className="font-medium">{title}</p><ul className="list-disc pl-5">{items.map((l) => <li key={l}>{l}</li>)}</ul></div>;
  return <div className="space-y-4">
    <div className="rounded-md border bg-muted/30 p-3 text-sm space-y-2" data-testid="text-form-questions-impact">
      <p className="font-medium">What changes from version {p.currentVersion} to {p.template.version}</p>
      {list("Added", p.added, "list-preview-added")}
      {list("Edited", p.changed, "list-preview-changed")}
      {list("Removed", p.removed, "list-preview-removed")}
      {!p.added.length && !p.changed.length && !p.removed.length && <p>Only the question order changes.</p>}
      <ul className="text-xs text-muted-foreground space-y-0.5 pt-1 border-t">
        <li><strong>{p.openForms}</strong> open form{p.openForms === 1 ? "" : "s"} not yet started will show the new version.</li>
        <li><strong>{p.inProgressDrafts}</strong> saved draft{p.inProgressDrafts === 1 ? "" : "s"} will stay on the version the person started. They will be told about the update and can choose to switch.</li>
        <li><strong>{p.submittedCopies}</strong> submitted cop{p.submittedCopies === 1 ? "y keeps" : "ies keep"} the questions they were answered against.</li>
      </ul>
    </div>
    <div className="rounded-md border p-3 space-y-4" data-testid="form-questions-preview">
      <p className="text-xs text-muted-foreground">How staff will see the form. You can try typing — nothing here is saved.</p>
      {p.template.fields.map((f) => <FieldInput key={f.key} itemId="preview" field={f} value={answers[f.key] ?? ""} onChange={(v) => onAnswer(f.key, v)} />)}
    </div>
  </div>;
}
