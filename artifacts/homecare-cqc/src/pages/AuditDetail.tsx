import { useState } from "react";
import { Link } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { StaffMemberPicker } from "@/components/shared/StaffMemberPicker";
import { Label } from "@/components/ui/label";
import { AuditCitations, AuditProvenance } from "@/components/AuditProvenance";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  useUpdateAudit, useListAuditFindings, useCreateAuditFinding, useUpdateAuditFinding,
  useAddAuditFollowup, useListKloes, useListDocuments, useListEvidence,
  getListAuditsQueryKey, getListAuditFindingsQueryKey, getListActionsQueryKey,
  getListActionProposalsQueryKey,
  type Audit, type AuditFinding,
} from "@workspace/api-client-react";

const inspectionTypes = { internal: "Internal inspection", mock: "Mock CQC inspection",
  official: "Official CQC inspection" } as const;
const emptyFinding = { title: "", detail: "", findingType: "observation" as "observation" | "gap" | "strength",
  kloeId: 0, documentId: 0, evidenceId: 0 };

export function AuditDetail({ audit, onClose }: { audit: Audit; onClose: () => void }) {
  const aiReview = audit.recordKind === "ai_evidence_review";
  const qc = useQueryClient();
  const { toast } = useToast();
  const [form, setForm] = useState({ title: audit.title, auditDate: audit.auditDate ?? "",
    inspectionType: audit.inspectionType ?? "", conductedBy: audit.conductedBy ?? "",
    overallRating: audit.overallRating ?? "", notes: audit.notes ?? "",
    reportDocumentId: audit.reportDocumentId ?? 0 });
  const [revision, setRevision] = useState(audit.updatedAt);
  const [finding, setFinding] = useState(emptyFinding);
  const [editing, setEditing] = useState<AuditFinding | null>(null);
  const [followup, setFollowup] = useState<number | null>(null);
  const [task, setTask] = useState({ title: "", assignee: "", dueDate: "",
    priority: "Medium", description: "" });
  const update = useUpdateAudit();
  const createFinding = useCreateAuditFinding();
  const updateFinding = useUpdateAuditFinding();
  const createAction = useAddAuditFollowup();
  const { data: findings = [], refetch, error: findingError } = useListAuditFindings(audit.id);
  const { data: kloes = [] } = useListKloes();
  const { data: docs = [] } = useListDocuments();
  const { data: evidence = [] } = useListEvidence();
  const busy = update.isPending || createFinding.isPending || updateFinding.isPending || createAction.isPending;
  const showError = (e: unknown) => toast({ title: "Could not save",
    description: (e as Error).message || "Refresh and try again.", variant: "destructive" });
  async function saveAudit() {
    try {
      const result = await update.mutateAsync({ id: audit.id, data: aiReview ? {
        title: form.title, notes: form.notes, updatedAt: revision,
      } : {
        ...form, updatedAt: revision,
        inspectionType: form.inspectionType ? form.inspectionType as "internal" | "mock" | "official" : null,
        reportDocumentId: form.reportDocumentId || null,
        overallRating: form.overallRating || null,
      } });
      setRevision(result.updatedAt);
      await qc.invalidateQueries({ queryKey: getListAuditsQueryKey() });
      toast({ title: aiReview ? "Evidence review updated" : "Inspection updated" });
    } catch (e) { showError(e); }
  }
  async function saveFinding() {
    if (!finding.title.trim() || !finding.detail.trim() || !finding.kloeId) {
      toast({ title: "Title, finding and KLOE are required", variant: "destructive" }); return;
    }
    try {
      const data = { title: finding.title.trim(), detail: finding.detail.trim(), findingType: finding.findingType,
        kloeId: finding.kloeId, documentId: finding.documentId || null,
        evidenceId: finding.evidenceId || null };
      if (editing) await updateFinding.mutateAsync({
        id: audit.id, findingId: editing.id, data: { ...data, updatedAt: editing.updatedAt },
      });
      else await createFinding.mutateAsync({ id: audit.id, data });
      setEditing(null); setFinding(emptyFinding);
      await refetch();
      await qc.invalidateQueries({ queryKey: getListActionProposalsQueryKey() });
      toast({ title: "Finding saved" });
    } catch (e) { showError(e); }
  }
  async function addFollowup() {
    if (!followup || !task.title.trim() || !task.assignee.trim() || !task.dueDate) {
      toast({ title: "Confirm title, owner and deadline", variant: "destructive" }); return;
    }
    try {
      await createAction.mutateAsync({ id: audit.id, findingId: followup, data: {
        title: task.title.trim(), description: task.description || null,
        assignee: task.assignee.trim(), dueDate: task.dueDate, priority: task.priority as "High" | "Medium" | "Low",
      } });
      setFollowup(null); setTask({ title: "", assignee: "", dueDate: "", priority: "Medium", description: "" });
      await refetch(); await qc.invalidateQueries({ queryKey: getListActionsQueryKey() });
      await qc.invalidateQueries({ queryKey: getListActionProposalsQueryKey() });
      toast({ title: "Follow-up added to Action Plan" });
    } catch (e) { showError(e); }
  }
  return <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
    <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
      <DialogHeader><DialogTitle>{audit.title}</DialogTitle></DialogHeader>
      {aiReview && audit.provenance && <AuditProvenance provenance={audit.provenance} />}
      {!aiReview && <><p className="text-sm text-muted-foreground">Historic records without a type are unclassified, not official CQC judgements.
        The rating below is a recorded inspection judgement; it does not change the current CQC rating.</p>
      <p className="text-xs text-muted-foreground">Select an existing upload from Documents as the report or supporting file.
        Linking a file does not verify its contents. Unverified uploads remain excluded from the whole-service AI review
        until scanned there; unsupported files are never treated as reviewed.</p></>}
      <div className="grid sm:grid-cols-2 gap-3">
        <label className="text-sm">Title<Input value={form.title} onChange={e => setForm({ ...form, title: e.target.value })} /></label>
        {!aiReview && <><label className="text-sm">Inspection date<Input type="date" value={form.auditDate} onChange={e => setForm({ ...form, auditDate: e.target.value })} /></label>
        <label className="text-sm">Inspection type
          <select className="w-full rounded-md border bg-background p-2" value={form.inspectionType}
            onChange={e => setForm({ ...form, inspectionType: e.target.value })}>
            <option value="">Unclassified (legacy)</option>
            {Object.entries(inspectionTypes).map(([key, value]) => <option key={key} value={key}>{value}</option>)}
          </select></label>
        <label className="text-sm">Conducted by<Input value={form.conductedBy}
          onChange={e => setForm({ ...form, conductedBy: e.target.value })} /></label>
        <label className="text-sm">Recorded inspection judgement<Input value={form.overallRating}
          onChange={e => setForm({ ...form, overallRating: e.target.value })} /></label>
        <label className="text-sm">Report from Documents
          <select className="w-full rounded-md border bg-background p-2" value={form.reportDocumentId}
            onChange={e => setForm({ ...form, reportDocumentId: Number(e.target.value) })}>
            <option value={0}>No report attached</option>
            {docs.map(d => <option key={d.id} value={d.id}>{d.fileName}</option>)}
          </select></label></>}
      </div>
      <label className="text-sm">{aiReview ? "Evidence-review summary" : "Inspection summary"}<Textarea value={form.notes}
        onChange={e => setForm({ ...form, notes: e.target.value })} /></label>
      <div className="flex gap-3 items-center"><Button disabled={busy || !form.title.trim()} onClick={() => void saveAudit()}>{aiReview ? "Save review notes" : "Save inspection"}</Button>
        {!aiReview && <><Link href="/documents" className="text-sm underline">Upload or view a report in Documents</Link>
        {form.reportDocumentId > 0 && <Link href="/documents" className="text-sm underline">View attached report</Link>}</>}</div>
      <div className="border-t pt-4 space-y-4">
        <h3 className="font-semibold">{aiReview ? "KLOE suggestions and manual follow-up" : "KLOE findings and follow-up"}</h3>
        {findingError && <p role="alert" className="text-destructive text-sm">
          Findings could not be loaded: {(findingError as Error).message}</p>}
        {!findingError && findings.length === 0 && <p className="text-sm text-muted-foreground">No findings recorded yet.</p>}
        {findings.map(f => {
          const pending = f.actions.filter(a => a.status !== "Completed");
          const overdue = pending.filter(a => a.dueDate && a.dueDate < new Date().toISOString().slice(0, 10));
          return <section key={f.id} className="rounded-md border p-3 space-y-2 text-sm">
            <div className="flex justify-between gap-3"><strong>{f.kloeCode} · {f.title} · {f.findingType.replace("_", " ")}</strong>
              {!f.aiSuggestion && <Button size="sm" variant="outline" onClick={() => { setEditing(f);
                setFinding({ title: f.title, detail: f.detail, findingType: f.findingType, kloeId: f.kloeId,
                  documentId: f.documentId ?? 0, evidenceId: f.evidenceId ?? 0 }); }}>Edit</Button>}</div>
            {f.aiSuggestion && <p className="text-xs font-medium text-muted-foreground">AI suggestion recorded by a manager · not automatically verified</p>}
            <p className="whitespace-pre-wrap">{f.detail}</p>
            {!!f.sourceCitations?.length && <AuditCitations sources={f.sourceCitations} />}
            <div className="flex gap-3 flex-wrap">
              {f.documentId && <Link href="/documents" className="underline">Supporting document #{f.documentId}</Link>}
              {f.evidenceId && <Link href="/evidence" className="underline">Evidence record #{f.evidenceId}</Link>}
            </div>
            <p>{f.actions.length} linked actions · {pending.length} outstanding · {overdue.length} overdue · {f.actions.length - pending.length} completed</p>
            {f.actions.map(a => <Link key={a.id} href={`/actions#action-${a.id}`}
              className="block underline">{a.title} — {a.status}{a.dueDate ? ` · due ${a.dueDate}` : ""}</Link>)}
            <Button variant="outline" size="sm" onClick={() => { setFollowup(f.id);
              setTask({ title: `Address: ${f.title}`, description: f.detail, assignee: "",
                dueDate: "", priority: "Medium" }); }}>Add follow-up action</Button>
          </section>;
        })}
        {followup && <div className="border rounded-md p-3 space-y-2">
          <strong>Approve an active Action Plan task</strong>
          <Input placeholder="Action title" value={task.title} onChange={e => setTask({ ...task, title: e.target.value })} />
          <Textarea placeholder="Action details" value={task.description} onChange={e => setTask({ ...task, description: e.target.value })} />
          <div className="grid sm:grid-cols-3 gap-2">
            <StaffMemberPicker
              value={task.assignee}
              onChange={(val) => setTask({ ...task, assignee: val })}
              placeholder="Select owner"
            />
            <Input type="date" value={task.dueDate} onChange={e => setTask({ ...task, dueDate: e.target.value })} />
            <select className="rounded border bg-background p-2" value={task.priority}
              onChange={e => setTask({ ...task, priority: e.target.value })}>
              <option>High</option><option>Medium</option><option>Low</option>
            </select></div>
          <Button disabled={busy} onClick={() => void addFollowup()}>Create active task</Button>
          <Button variant="ghost" onClick={() => setFollowup(null)}>Cancel</Button>
        </div>}
        {!aiReview && <div className="rounded-md border p-3 space-y-2">
          <h4 className="font-medium">{editing ? "Edit finding" : "Record finding"}</h4>
          <Input placeholder="Finding title" value={finding.title} onChange={e => setFinding({ ...finding, title: e.target.value })} />
          <Textarea placeholder="What was observed? Cite the evidence, not a presumed compliance rating." value={finding.detail}
            onChange={e => setFinding({ ...finding, detail: e.target.value })} />
          <label className="block text-sm">Finding type
            <select className="w-full rounded border bg-background p-2" value={finding.findingType}
              onChange={e => setFinding({ ...finding,
                findingType: e.target.value as "observation" | "gap" | "strength" })}>
              <option value="observation">Observation · no automatic action proposal</option>
              <option value="gap">Confirmed gap · propose follow-up</option>
              <option value="strength">Strength · no action proposed</option>
            </select></label>
          <select aria-label="KLOE section" className="w-full rounded border bg-background p-2" value={finding.kloeId}
            onChange={e => setFinding({ ...finding, kloeId: Number(e.target.value), evidenceId: 0 })}>
            <option value={0}>Choose a KLOE section</option>
            {kloes.map(k => <option key={k.id} value={k.id}>{k.code} · {k.question}</option>)}
          </select>
          <div className="grid sm:grid-cols-2 gap-2">
            <label className="text-sm">Supporting report
              <select className="w-full rounded border bg-background p-2" value={finding.documentId}
                onChange={e => setFinding({ ...finding, documentId: Number(e.target.value) })}>
                <option value={0}>No file linked</option>
                {docs.map(d => <option key={d.id} value={d.id}>{d.fileName}</option>)}
              </select></label>
            <label className="text-sm">Evidence Library record
              <select className="w-full rounded border bg-background p-2" value={finding.evidenceId}
                onChange={e => setFinding({ ...finding, evidenceId: Number(e.target.value) })}>
                <option value={0}>No record linked</option>
                {evidence.filter(e => e.kloeId === finding.kloeId).map(e =>
                  <option key={e.id} value={e.id}>{e.title}</option>)}
              </select></label>
          </div>
          <div className="flex gap-2"><Button disabled={busy} onClick={() => void saveFinding()}>{editing ? "Save finding" : "Add finding"}</Button>
            {editing && <Button variant="outline" onClick={() => { setEditing(null); setFinding(emptyFinding); }}>Cancel edit</Button>}</div>
        </div>}
      </div>
    </DialogContent>
  </Dialog>;
}