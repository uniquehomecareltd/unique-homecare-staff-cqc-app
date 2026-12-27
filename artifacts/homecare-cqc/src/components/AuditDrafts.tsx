import { useState } from "react";
import { Link } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import { Sparkles } from "lucide-react";
import { useListAuditDrafts, getListAuditDraftsQueryKey, useSetAuditDraftSettings,
  useEditAuditDraft, useDecideAuditDraft, getListAuditsQueryKey,
  type AuditDraft, type AuditDraftEdit } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { AuditCitations, AuditProvenance } from "./AuditProvenance";

export function AuditDrafts({ onOpenAudit }: { onOpenAudit: (id: number) => void }) {
  const query = useListAuditDrafts({ query: { queryKey: getListAuditDraftsQueryKey(), refetchInterval: 15000 } });
  const settings = useSetAuditDraftSettings();
  const [selected, setSelected] = useState<AuditDraft | null>(null);
  const qc = useQueryClient();
  const { toast } = useToast();
  const data = query.data;
  async function toggle(enabled: boolean) {
    if (!data) return;
    try {
      const next = await settings.mutateAsync({ data: { enabled, version: data.settingsVersion } });
      qc.setQueryData(getListAuditDraftsQueryKey(), next);
    } catch (e) {
      toast({ title: "Could not change automatic drafting", description: (e as Error).message, variant: "destructive" });
      await query.refetch();
    }
  }
  return <section className="rounded-xl border bg-card p-5 space-y-4" data-testid="section-audit-drafts">
    <div className="flex items-center gap-2"><Sparkles className="h-5 w-5 text-primary" />
      <h2 className="text-lg font-semibold">AI evidence-review drafts</h2></div>
    <p className="text-sm text-muted-foreground">Turn the current completed whole-service review into an editable audit record here.
      This reuses existing AI suggestions, with no new external AI request. It does not invent an inspection,
      care outcome, conductor, date or rating.</p>
    {query.isLoading && <p>Checking review and saved drafts…</p>}
    {query.error && <p role="alert" className="text-destructive">Drafts could not be loaded: {(query.error as Error).message}</p>}
    {data && <>
      <label className="flex items-start gap-3 text-sm">
        <input type="checkbox" className="mt-1" checked={data.enabled} disabled={settings.isPending}
          onChange={e => void toggle(e.target.checked)} data-testid="checkbox-auto-audit-drafts" />
        <span>I want automatic audit drafts from eligible Service Reviews while Audit Log is open.
          <span className="block text-muted-foreground">Opt-in is saved for this service. Checked every 15 seconds on this page;
            there is no background scheduler. Approval always requires a manager.</span></span>
      </label>
      <div className="rounded-md bg-muted/40 p-3 text-sm space-y-1" data-testid="status-audit-review">
        <p className="font-medium">Service Review: {data.reviewStatus} · {data.eligible ? "ready to reuse" : "not ready for audit approval"}</p>
        <p>{data.message}</p>
        <Link href="/service-review" className="underline" data-testid="link-service-review">Open whole-service review and consent</Link>
      </div>
      {!data.drafts.length && <p className="text-sm text-muted-foreground">
        {data.eligible ? "Enable automatic drafts above to create your first review draft." : "No drafts yet. Complete a current, consented Service Review first."}</p>}
      <div className="space-y-2">{[...data.drafts].reverse().map(d =>
        <div key={d.id} className="border rounded-md p-3 flex flex-wrap justify-between items-center gap-3" data-testid={`card-audit-draft-${d.id}`}>
          <div><p className="font-medium">{d.title}</p><p className="text-xs text-muted-foreground">
            {d.status} · reviewed {new Date(d.provenance.reviewedAt).toLocaleString()}
            {d.status === "draft" && d.provenance.reviewKey !== data.currentReviewKey && " · stale / approval unavailable"}</p></div>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={() => setSelected(d)} data-testid={`button-review-draft-${d.id}`}>
              {d.status === "draft" ? "Review and edit draft" : "View decision"}</Button>
            {d.auditId && <Button size="sm" onClick={() => onOpenAudit(d.auditId!)} data-testid={`button-open-approved-${d.id}`}>Open saved review</Button>}
          </div>
        </div>)}</div>
    </>}
    {selected && <DraftEditor key={selected.id} draft={selected}
      current={selected.provenance.reviewKey === data?.currentReviewKey}
      onClose={() => setSelected(null)} onOpenAudit={onOpenAudit} />}
  </section>;
}

const editOf = (d: AuditDraft): AuditDraftEdit => ({ revision: d.revision, title: d.title, notes: d.notes,
  findings: d.findings.map(({ key, title, detail, selected }) => ({ key, title, detail, selected })) });
function DraftEditor({ draft, current, onClose, onOpenAudit }: {
  draft: AuditDraft; current: boolean; onClose: () => void; onOpenAudit: (id: number) => void;
}) {
  const [saved, setSaved] = useState(draft);
  const [form, setForm] = useState(editOf(draft));
  const [confirmation, setConfirmation] = useState<"approve" | "reject" | null>(null);
  const edit = useEditAuditDraft();
  const decide = useDecideAuditDraft();
  const { toast } = useToast();
  const qc = useQueryClient();
  const dirty = JSON.stringify(form) !== JSON.stringify(editOf(saved));
  const busy = edit.isPending || decide.isPending;
  const readOnly = saved.status !== "draft";
  const valid = form.title.trim() && form.title.length <= 200 && form.notes.length <= 8000 &&
    form.findings.every(f => f.title.trim() && f.title.length <= 200 && f.detail.trim() && f.detail.length <= 4000);
  const error = (e: unknown) => toast({ title: "Draft not saved", description: (e as Error).message, variant: "destructive" });
  async function save() {
    try {
      const next = await edit.mutateAsync({ id: saved.id, data: form });
      setSaved(next); setForm(editOf(next));
      await qc.invalidateQueries({ queryKey: getListAuditDraftsQueryKey() });
      toast({ title: "Draft edits saved" });
    } catch (e) { error(e); }
  }
  async function confirm() {
    if (!confirmation || dirty || (confirmation === "approve" && (!current || !valid))) return;
    try {
      const next = await decide.mutateAsync({ id: saved.id, data: { decision: confirmation, revision: saved.revision } });
      setSaved(next); setForm(editOf(next)); setConfirmation(null);
      await Promise.all([qc.invalidateQueries({ queryKey: getListAuditDraftsQueryKey() }),
        qc.invalidateQueries({ queryKey: getListAuditsQueryKey() })]);
      toast({ title: next.status === "approved" ? "Evidence-review record saved — no actions created" : "Draft rejected — no audit created" });
    } catch (e) { error(e); await qc.invalidateQueries({ queryKey: getListAuditDraftsQueryKey() }); }
  }
  return <Dialog open onOpenChange={open => { if (!open && !busy) onClose(); }}>
    <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
      <DialogHeader><DialogTitle>Review AI audit draft</DialogTitle>
        <DialogDescription>{saved.status} · Manager-only. Edit and select suggestions before explicitly approving.</DialogDescription></DialogHeader>
      <AuditProvenance provenance={saved.provenance} />
      {!current && !readOnly && <p role="alert" className="text-destructive text-sm">
        This draft is not from the current eligible review. You may edit or reject it, but approval is blocked.</p>}
      <fieldset disabled={busy || readOnly} className="space-y-3">
        <label className="block text-sm">Record title<Input data-testid="input-audit-draft-title" maxLength={200}
          value={form.title} onChange={e => setForm({ ...form, title: e.target.value })} /></label>
        <label className="block text-sm">Evidence-review summary<Textarea data-testid="input-audit-draft-notes" maxLength={8000}
          value={form.notes} onChange={e => setForm({ ...form, notes: e.target.value })} /></label>
        {form.findings.map((f, i) => {
          const original = saved.findings[i];
          const change = (patch: Partial<typeof f>) => setForm({ ...form,
            findings: form.findings.map(x => x.key === f.key ? { ...x, ...patch } : x) });
          return <section className="border rounded-md p-3 space-y-3" key={f.key}>
            <label className="flex gap-2 text-sm font-medium"><input type="checkbox" checked={f.selected}
              data-testid={`checkbox-draft-finding-${i}`} onChange={e => change({ selected: e.target.checked })} />
              Include suggestion · {original.suggestionType.replaceAll("_", " ")} · KLOE #{original.kloeId}</label>
            <label className="block text-sm">Suggestion title<Input value={f.title} maxLength={200}
              data-testid={`input-draft-finding-title-${i}`} onChange={e => change({ title: e.target.value })} /></label>
            <label className="block text-sm">Review note<Textarea value={f.detail} maxLength={4000}
              data-testid={`input-draft-finding-detail-${i}`} onChange={e => change({ detail: e.target.value })} /></label>
            <p className="text-xs text-muted-foreground">AI suggestion, not a verified finding. No automatic assignment or completion.</p>
            <details><summary className="cursor-pointer text-sm">Original AI suggestion and citations</summary>
              <p className="text-sm whitespace-pre-wrap my-2">{original.originalSummary}</p>
              <AuditCitations sources={original.sources} /></details>
          </section>;
        })}
      </fieldset>
      {!form.findings.length && <p className="text-sm">No source-cited KLOE suggestions were available to include. See evidence scope and exclusions.</p>}
      {!readOnly && <div className="flex flex-wrap gap-2">
        <Button variant="outline" disabled={busy || !dirty || !valid} onClick={() => void save()} data-testid="button-save-audit-draft">Save edits</Button>
        <Button disabled={busy || dirty || !current || !valid} onClick={() => setConfirmation("approve")} data-testid="button-approve-audit-draft">Approve selected suggestions</Button>
        <Button variant="outline" disabled={busy || dirty} onClick={() => setConfirmation("reject")} data-testid="button-reject-audit-draft">Reject draft</Button>
        {dirty && <p className="text-sm w-full text-muted-foreground">Save edits before deciding. Your changes are not yet stored.</p>}
      </div>}
      {confirmation && <div className="border rounded-md p-3 space-y-3" role="alert">
        <p>{confirmation === "approve" ? `Save one AI evidence-review record with ${form.findings.filter(f => f.selected).length} selected suggestions? This is not an inspection or verification and will not create actions.` :
          "Reject this draft? No audit, finding or action will be created. This review will not generate the same draft again."}</p>
        <Button disabled={busy || dirty || (confirmation === "approve" && (!current || !valid))}
          onClick={() => void confirm()} data-testid="button-confirm-audit-decision">
          {busy ? "Saving decision…" : confirmation === "approve" ? "Confirm approval" : "Confirm rejection"}</Button>
        <Button variant="ghost" disabled={busy} onClick={() => setConfirmation(null)} data-testid="button-cancel-audit-decision">Cancel</Button>
      </div>}
      {saved.auditId && <Button onClick={() => { onOpenAudit(saved.auditId!); onClose(); }} data-testid="button-open-saved-audit">
        Open saved review and add a manual follow-up</Button>}
    </DialogContent>
  </Dialog>;
}