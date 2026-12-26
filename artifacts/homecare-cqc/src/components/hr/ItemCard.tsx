import { useRef, useState } from "react";
import {
  requestPersonnelUpload, scanPersonnelDocument, downloadPersonnelDocument, PersonnelCommandStatus, PersonnelUploadInputContentType,
  type PersonnelItem, type PersonnelDocument,
} from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { useToast } from "@/hooks/use-toast";
import { FileText, Upload, Download, Trash2, ShieldAlert, History, Pencil, ClipboardCheck, Archive, ChevronDown } from "lucide-react";
import { useHr, useHrCommand, HrStatus, catLabel, fmtDate, ErrorLine, NativeSelect } from "./core";
import { ItemEditorDialog } from "./ItemEditorDialog";
import { StructuredForm, findTemplate } from "./StructuredForm";
import { errorMessage } from "@/components/staff-portal/shared";

const ALLOWED = Object.values(PersonnelUploadInputContentType) as string[];

export function ItemCard({ item, isOwner }: { item: PersonnelItem; isOwner: boolean }) {
  const { mode, ws } = useHr();
  const template = findTemplate(ws.formTemplates, item.category);
  const manager = mode === "manager";
  const [editing, setEditing] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const [archiving, setArchiving] = useState(false);
  const ownerCanEdit = isOwner && !item.archived && !["verified", "not_applicable"].includes(item.status);

  return <article className="rounded-lg border bg-card" data-testid={`card-item-${item.id}`}>
    <header className="flex flex-wrap items-start justify-between gap-2 p-4 border-b">
      <div className="min-w-0">
        <p className="font-medium">{item.title}</p>
        <p className="text-xs text-muted-foreground">{catLabel(item.category)} · {item.phase === "recruitment" ? "Recruitment" : "Employment"}
          {item.expiryDate && <> · Expires {fmtDate(item.expiryDate)}</>}
          {item.policyVersion && <> · Version {item.policyVersion}</>}</p>
      </div>
      <div className="flex items-center gap-2">
        {item.archived && <HrStatus status="archived" />}
        <HrStatus status={item.status} testId={`status-item-${item.id}`} />
      </div>
    </header>
    <div className="p-4 space-y-4 text-sm">
      {item.instructions && <p className="whitespace-pre-wrap text-muted-foreground">{item.instructions}</p>}
      {item.status === "verified" && <p className="text-xs text-emerald-800">Verified by {item.verifiedBy ?? "a manager"} on {fmtDate(item.verifiedAt)}.</p>}
      {item.status === "expired" && <p className="text-xs text-rose-800">This record has passed its expiry date and needs renewing.</p>}

      {template && <StructuredForm item={item} template={template} isOwner={isOwner} />}
      {template ? (item.responseText && (isOwner || !manager) && <LegacyResponse text={item.responseText} id={item.id} />)
        : ownerCanEdit ? <OwnerResponse item={item} /> : item.responseText && (isOwner || !manager) ? <div className="rounded-md bg-muted/40 p-3 whitespace-pre-wrap" data-testid={`text-item-response-${item.id}`}>{item.responseText}</div> : null}
      {manager && !isOwner && !item.archived && <ManagerEvidence item={item} />}
      {manager && !isOwner && item.archived && item.responseText && <div className="rounded-md bg-muted/40 p-3 whitespace-pre-wrap" data-testid={`text-item-response-${item.id}`}><p className="text-xs font-medium text-muted-foreground mb-1">Their response (unverified)</p>{item.responseText}</div>}

      <Documents item={item} canUpload={(isOwner && ownerCanEdit) || (manager && !item.archived)} />

      {manager && !item.archived && <div className="flex flex-wrap gap-2 pt-1">
        <Button size="sm" variant="outline" onClick={() => setReviewing(true)} data-testid={`button-review-item-${item.id}`}><ClipboardCheck className="w-4 h-4 mr-1" />Review status</Button>
        <Button size="sm" variant="outline" onClick={() => setEditing(true)} data-testid={`button-edit-item-${item.id}`}><Pencil className="w-4 h-4 mr-1" />Edit</Button>
        <Button size="sm" variant="ghost" className="text-destructive" onClick={() => setArchiving(true)} data-testid={`button-archive-item-${item.id}`}><Archive className="w-4 h-4 mr-1" />Archive</Button>
      </div>}

      <HistoryList history={item.history} />
    </div>
    {editing && <ItemEditorDialog item={item} personId={item.personId} onClose={() => setEditing(false)} />}
    {reviewing && <ReviewDialog item={item} onClose={() => setReviewing(false)} />}
    {archiving && <ArchiveDialog item={item} onClose={() => setArchiving(false)} />}
  </article>;
}

function LegacyResponse({ text, id }: { text: string; id: number }) {
  return <div className="rounded-md border border-dashed p-3 whitespace-pre-wrap" data-testid={`text-item-response-${id}`}><p className="text-xs font-medium text-muted-foreground mb-1">Earlier free-text response (recorded before this form existed; not a completed form)</p>{text}</div>;
}

function ManagerEvidence({ item }: { item: PersonnelItem }) {
  const [open, setOpen] = useState(false);
  if (!open) return <div className="space-y-2">
    {item.responseText && <div className="rounded-md bg-muted/40 p-3 whitespace-pre-wrap" data-testid={`text-item-response-${item.id}`}><p className="text-xs font-medium text-muted-foreground mb-1">Recorded response (unverified)</p>{item.responseText}</div>}
    <Button size="sm" variant="outline" onClick={() => setOpen(true)} data-testid={`button-record-evidence-${item.id}`}>Record received evidence</Button>
  </div>;
  return <OwnerResponse item={item} asManager onDone={() => setOpen(false)} />;
}

function OwnerResponse({ item, asManager, onDone }: { item: PersonnelItem; asManager?: boolean; onDone?: () => void }) {
  const { toast } = useToast();
  const { refresh } = useHr();
  const [text, setText] = useState(item.responseText);
  const [ack, setAck] = useState(!!item.policyVersion && item.acknowledgedVersion === item.policyVersion);
  const [base, setBase] = useState(item.revision);
  const [dirty, setDirty] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const cmd = useHrCommand();
  const needsAck = !asManager && !!item.policyVersion;
  const remoteChanged = item.revision !== base;

  async function go(submit: boolean) {
    const r = await cmd.exec({ action: submit ? "submit_item" : "save_item", id: item.id, revision: base, responseText: text, acknowledgedVersion: asManager ? item.acknowledgedVersion : ack ? item.policyVersion : "" });
    setConfirm(false);
    if (r) {
      const next = r.workspace.items.find((i) => i.id === item.id);
      if (next) setBase(next.revision);
      setDirty(false);
      if (asManager) onDone?.();
      toast({ title: submit ? "Sent for checking" : "Saved", description: submit ? "A manager still needs to verify this." : undefined });
    }
  }
  function reload() { setText(item.responseText); setAck(!!item.policyVersion && item.acknowledgedVersion === item.policyVersion); setBase(item.revision); setDirty(false); cmd.clearError(); refresh(); }

  return <div className="space-y-2">
    {remoteChanged && dirty && <p className="text-xs text-amber-800">A newer version exists. Saving will be refused until you reload.</p>}
    <Label htmlFor={`resp-${item.id}`}>{asManager ? "Evidence received (e.g. DBS certificate number, issue date, update service check)" : "Your response"}</Label>
    {asManager && <p className="text-xs text-muted-foreground">Recorded on their behalf and logged under your name. You cannot acknowledge a policy for someone else. Use Review status to verify.</p>}
    <Textarea id={`resp-${item.id}`} rows={3} maxLength={12000} value={text} onChange={(e) => { setText(e.target.value); setDirty(true); }} data-testid={`input-item-response-${item.id}`} />
    {needsAck && <label className="flex gap-2 items-start"><Checkbox checked={ack} onCheckedChange={(v) => { setAck(v === true); setDirty(true); }} data-testid={`checkbox-item-ack-${item.id}`} />
      <span>I have read and understood version <strong>{item.policyVersion}</strong>.</span></label>}
    <ErrorLine error={cmd.error} onReload={cmd.conflict ? reload : undefined} />
    <div className="flex flex-wrap gap-2">
      <Button size="sm" variant="outline" disabled={cmd.busy || !dirty} onClick={() => void go(false)} data-testid={`button-save-item-${item.id}`}>{cmd.busy ? "Saving…" : "Save"}</Button>
      {asManager && <Button size="sm" variant="ghost" disabled={cmd.busy} onClick={onDone}>Close</Button>}
      <Button size="sm" disabled={cmd.busy || (needsAck && !ack)} onClick={() => setConfirm(true)} data-testid={`button-submit-item-${item.id}`}>Submit for checking</Button>
    </div>
    <Dialog open={confirm} onOpenChange={(o) => !cmd.busy && setConfirm(o)}>
      <DialogContent><DialogHeader><DialogTitle>Submit "{item.title}"?</DialogTitle>
        <DialogDescription>A copy is kept exactly as sent. Your manager will check it — submitting does not mean it is verified.</DialogDescription></DialogHeader>
        <DialogFooter><Button variant="outline" onClick={() => setConfirm(false)} disabled={cmd.busy}>Keep editing</Button>
          <Button onClick={() => void go(true)} disabled={cmd.busy} data-testid={`button-confirm-submit-item-${item.id}`}>{cmd.busy ? "Submitting…" : "Submit"}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  </div>;
}

const phaseFor = (s: string): Phase => s === "clean" ? "clean" : s === "pending" || s === "scanning" ? "waiting" : s === "error" ? "error" : "quarantined";
type Phase = "waiting" | "idle" | "requesting" | "uploading" | "scanning" | "clean" | "quarantined" | "error";
const PHASE_TEXT: Record<Phase, string> = {
  waiting: "The safety check is still running. Use \"Check again\" in a few minutes — a stalled check can be retried after about 8 minutes.",
  idle: "", requesting: "Preparing secure upload…", uploading: "Uploading file…", scanning: "Checking file for malware…",
  clean: "File is clean and attached.", quarantined: "File failed the safety scan and is quarantined. It cannot be opened. Upload a different copy.", error: "",
};

export function Documents({ item, canUpload }: { item: PersonnelItem; canUpload: boolean }) {
  const { mode, requestOpts, refresh } = useHr();
  const { toast } = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const [phase, setPhase] = useState<Phase>("idle");
  const [msg, setMsg] = useState("");
  const [removing, setRemoving] = useState<PersonnelDocument | null>(null);
  const dbsBlocked = item.category === "dbs" && (!item.retentionReason.trim() || !item.retentionUntil);
  const busy = phase === "requesting" || phase === "uploading" || phase === "scanning";

  async function upload(file: File) {
    setMsg("");
    if (!ALLOWED.includes(file.type)) { setPhase("error"); setMsg("Only PDF, PNG or JPEG files are accepted."); return; }
    if (file.size > 10485760) { setPhase("error"); setMsg("Files must be 10 MB or smaller."); return; }
    try {
      setPhase("requesting");
      const up = await requestPersonnelUpload({ itemId: item.id, fileName: file.name.slice(0, 200), contentType: file.type as PersonnelUploadInputContentType, size: file.size }, requestOpts);
      setPhase("uploading");
      const put = await fetch(up.uploadUrl, { method: "PUT", body: file, headers: { "Content-Type": file.type } });
      if (!put.ok) throw new Error("upload");
      setPhase("scanning");
      const doc = await scanPersonnelDocument(up.id, requestOpts);
      setPhase(phaseFor(doc.status));
      refresh();
    } catch (e) {
      setPhase("error"); setMsg(errorMessage(e, "Upload did not complete. Nothing was attached — try again."));
      refresh();
    } finally { if (fileRef.current) fileRef.current.value = ""; }
  }

  async function rescan(d: PersonnelDocument) {
    try { setPhase("scanning"); const doc = await scanPersonnelDocument(d.id, requestOpts); setPhase(phaseFor(doc.status)); }
    catch (e) { setPhase("error"); setMsg(errorMessage(e, "Scan could not run. Try again shortly.")); }
    finally { refresh(); }
  }

  async function download(d: PersonnelDocument) {
    try {
      const blob = await downloadPersonnelDocument(d.id, { ...requestOpts, responseType: "blob" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a"); a.href = url; a.download = d.fileName; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
    } catch (e) { toast({ title: "Download failed", description: errorMessage(e, "Try again."), variant: "destructive" }); }
  }

  return <div className="space-y-2">
    {item.documents.length > 0 && <ul className="divide-y rounded-md border">
      {item.documents.filter((d) => d.status !== "removed").map((d) => <li key={d.id} className="flex flex-wrap items-center gap-2 p-2.5" data-testid={`row-document-${d.id}`}>
        <FileText className="w-4 h-4 text-muted-foreground" />
        <span className="flex-1 min-w-0 truncate">{d.fileName}</span>
        <span className="text-xs text-muted-foreground">{(d.size / 1024).toFixed(0)} KB · {fmtDate(d.createdAt)}</span>
        <HrStatus status={d.status} testId={`status-document-${d.id}`} />
        {d.status === "clean"
          ? <Button size="sm" variant="ghost" onClick={() => void download(d)} data-testid={`button-download-${d.id}`}><Download className="w-4 h-4" /><span className="sr-only">Download</span></Button>
          : d.status === "removal_pending" ? <span className="text-xs text-muted-foreground">Unavailable — removal not finished</span>
          : d.status === "pending" || d.status === "scanning" || d.status === "error" ? <Button size="sm" variant="ghost" disabled={busy} onClick={() => void rescan(d)} data-testid={`button-rescan-${d.id}`}>Check again</Button>
          : <ShieldAlert className="w-4 h-4 text-rose-700" aria-label="Quarantined — cannot be opened" />}
        {mode === "manager" && (d.status === "removal_pending"
          ? <Button size="sm" variant="outline" className="text-destructive" onClick={() => setRemoving(d)} data-testid={`button-retry-remove-${d.id}`}>Retry removal</Button>
          : <Button size="sm" variant="ghost" className="text-destructive" onClick={() => setRemoving(d)} data-testid={`button-remove-document-${d.id}`}><Trash2 className="w-4 h-4" /><span className="sr-only">{item.archived ? "Remove original for retention" : "Remove"}</span></Button>)}
      </li>)}
    </ul>}
    {canUpload && (dbsBlocked
      ? <p className="text-xs text-muted-foreground rounded-md border border-dashed p-2.5">Full DBS certificate uploads are blocked until a manager records a retention reason and retention date. Record the certificate number and issue date in the response instead.</p>
      : <div className="flex flex-wrap items-center gap-2">
        <input ref={fileRef} type="file" accept=".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) void upload(f); }} data-testid={`input-file-${item.id}`} />
        <Button size="sm" variant="outline" disabled={busy} onClick={() => fileRef.current?.click()} data-testid={`button-upload-${item.id}`}><Upload className="w-4 h-4 mr-1" />Upload document</Button>
        <span className="text-xs text-muted-foreground">PDF, PNG or JPEG, up to 10 MB</span>
      </div>)}
    {phase !== "idle" && <p role="status" className={phase === "quarantined" || (phase === "error" && !!msg) ? "text-xs text-destructive" : "text-xs text-muted-foreground"} data-testid={`text-upload-phase-${item.id}`}>{msg || PHASE_TEXT[phase] || "The safety check failed to run. Use \"Check again\" shortly."}</p>}
    {removing && <RemoveDocDialog item={item} doc={removing} onClose={() => setRemoving(null)} />}
  </div>;
}

function RemoveDocDialog({ item, doc, onClose }: { item: PersonnelItem; doc: PersonnelDocument; onClose: () => void }) {
  const cmd = useHrCommand();
  const [notes, setNotes] = useState("");
  const [sure, setSure] = useState(false);
  return <Dialog open onOpenChange={(o) => !o && !cmd.busy && onClose()}>
    <DialogContent><DialogHeader><DialogTitle>{doc.status === "removal_pending" ? "Retry removing" : "Remove"} "{doc.fileName}"?</DialogTitle>
      <DialogDescription>{doc.status === "removal_pending" ? "A previous removal did not finish. The file is already inaccessible; this retries permanent deletion from storage." : item.archived ? "This item is archived. Removing the original supports your retention schedule; the item record and history remain." : "The file will be permanently deleted from storage."} The removal and your reason are kept in the item history.</DialogDescription></DialogHeader>
      <Label htmlFor="rm-notes">Reason (required)</Label>
      <Textarea id="rm-notes" value={notes} maxLength={12000} onChange={(e) => setNotes(e.target.value)} data-testid="input-remove-notes" />
      <label className="flex gap-2 text-sm"><Checkbox checked={sure} onCheckedChange={(v) => setSure(v === true)} data-testid="checkbox-confirm-remove" />I understand this cannot be undone.</label>
      <ErrorLine error={cmd.error} />
      <DialogFooter><Button variant="outline" onClick={onClose} disabled={cmd.busy}>Keep file</Button>
        <Button variant="destructive" disabled={!sure || !notes.trim() || cmd.busy} data-testid="button-confirm-remove-document"
          onClick={async () => { if (await cmd.exec({ action: "remove_document", id: item.id, revision: item.revision, documentId: doc.id, notes: notes.trim() })) onClose(); }}>
          {cmd.busy ? "Removing…" : "Remove permanently"}</Button></DialogFooter>
    </DialogContent>
  </Dialog>;
}

const REVIEW_OPTIONS = Object.values(PersonnelCommandStatus);
function ReviewDialog({ item, onClose }: { item: PersonnelItem; onClose: () => void }) {
  const cmd = useHrCommand();
  const [status, setStatus] = useState<PersonnelCommandStatus>(REVIEW_OPTIONS.includes(item.status as PersonnelCommandStatus) ? item.status as PersonnelCommandStatus : "awaiting_verification");
  const [notes, setNotes] = useState("");
  const [checked, setChecked] = useState(false);
  const verifying = status === "verified";
  return <Dialog open onOpenChange={(o) => !o && !cmd.busy && onClose()}>
    <DialogContent><DialogHeader><DialogTitle>Review "{item.title}"</DialogTitle>
      <DialogDescription>Record what you have personally checked. Your name and the date are stored.</DialogDescription></DialogHeader>
      <div className="space-y-3">
        <div className="space-y-1.5"><Label htmlFor="rv-status">Status</Label>
          <NativeSelect id="rv-status" value={status} onChange={(e) => setStatus(e.target.value as PersonnelCommandStatus)} data-testid="select-review-status">
            {REVIEW_OPTIONS.map((s) => <option key={s} value={s}>{s.replace(/_/g, " ")}</option>)}</NativeSelect></div>
        <div className="space-y-1.5"><Label htmlFor="rv-notes">Notes and reason (required)</Label>
          <Textarea id="rv-notes" value={notes} maxLength={12000} placeholder={verifying ? "e.g. Original passport seen in person, number checked, copy certified" : "What is missing or why the status changed"} onChange={(e) => setNotes(e.target.value)} data-testid="input-review-notes" /></div>
        {verifying && <label className="flex gap-2 text-sm"><Checkbox checked={checked} onCheckedChange={(v) => setChecked(v === true)} data-testid="checkbox-confirm-verify" />I have checked the original evidence myself. This is not an automated clearance.</label>}
        <ErrorLine error={cmd.error} />
      </div>
      <DialogFooter><Button variant="outline" onClick={onClose} disabled={cmd.busy}>Cancel</Button>
        <Button disabled={!notes.trim() || (verifying && !checked) || cmd.busy} data-testid="button-confirm-review"
          onClick={async () => { if (await cmd.exec({ action: "review_item", id: item.id, revision: item.revision, status, notes: notes.trim() })) onClose(); }}>{cmd.busy ? "Saving…" : "Save review"}</Button></DialogFooter>
    </DialogContent>
  </Dialog>;
}

function ArchiveDialog({ item, onClose }: { item: PersonnelItem; onClose: () => void }) {
  const cmd = useHrCommand();
  const [notes, setNotes] = useState("");
  return <Dialog open onOpenChange={(o) => !o && !cmd.busy && onClose()}>
    <DialogContent><DialogHeader><DialogTitle>Archive "{item.title}"?</DialogTitle>
      <DialogDescription>The item leaves the active checklist. Its history and submitted copies remain available.</DialogDescription></DialogHeader>
      <Label htmlFor="ar-notes">Reason (required)</Label>
      <Textarea id="ar-notes" value={notes} maxLength={12000} onChange={(e) => setNotes(e.target.value)} data-testid="input-archive-notes" />
      <ErrorLine error={cmd.error} />
      <DialogFooter><Button variant="outline" onClick={onClose} disabled={cmd.busy}>Cancel</Button>
        <Button variant="destructive" disabled={!notes.trim() || cmd.busy} data-testid="button-confirm-archive"
          onClick={async () => { if (await cmd.exec({ action: "archive_item", id: item.id, revision: item.revision, notes: notes.trim() })) onClose(); }}>{cmd.busy ? "Archiving…" : "Archive"}</Button></DialogFooter>
    </DialogContent>
  </Dialog>;
}

export function HistoryList({ history }: { history: PersonnelItem["history"] }) {
  if (!history.length) return null;
  return <Collapsible>
    <CollapsibleTrigger className="flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground" data-testid="button-toggle-history">
      <History className="w-3.5 h-3.5" />History ({history.length})<ChevronDown className="w-3.5 h-3.5" /></CollapsibleTrigger>
    <CollapsibleContent>
      <ol className="mt-2 space-y-2 border-l pl-3">
        {[...history].reverse().map((h, i) => <li key={i} className="text-xs">
          <p><span className="font-medium">{h.action.replace(/_/g, " ")}</span> · {h.actor} · {new Date(h.at).toLocaleString("en-GB")}</p>
          {h.notes && <p className="text-muted-foreground whitespace-pre-wrap">{h.notes}</p>}
        </li>)}
      </ol>
    </CollapsibleContent>
  </Collapsible>;
}

