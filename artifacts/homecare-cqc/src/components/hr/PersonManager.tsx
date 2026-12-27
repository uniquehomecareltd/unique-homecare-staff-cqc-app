import { useState } from "react";
import { PersonnelCommandDecision, type PersonnelPerson, type PersonnelReference } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Plus, Link2, Gavel, UserPlus, Settings2, Printer, Download, Mail, FileDown } from "lucide-react";
import { EmailDialog } from "@/components/staff-portal/EmailDialog";
import { ITEM_FILTERS, matchesItemFilter, type ItemFilter, useHr, useHrCommand, HrStatus, ErrorLine, NativeSelect, ShareUrlDialog, fmtDate, toDateInput, catLabel } from "./core";
import { ItemCard, HistoryList } from "./ItemCard";
import { ItemEditorDialog } from "./ItemEditorDialog";
import { APP_FIELDS } from "./ApplicationForm";
import { PersonnelDocuments } from "./PersonnelDocuments";
import { FormExportDialog } from "./FormExportDialog";

export function PersonManager({ person }: { person: PersonnelPerson }) {
  const { ws, meId } = useHr();
  const items = ws.items.filter((i) => i.personId === person.id);
  const refs = ws.references.filter((r) => r.personId === person.id);
  const [showArchived, setShowArchived] = useState(false);
  const [filter, setFilter] = useState<ItemFilter>("outstanding");
  const [phase, setPhase] = useState<"all" | "recruitment" | "employment">("all");
  const [adding, setAdding] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [tab, setTab] = useState("checklist");
  const active = items.filter((i) => !i.archived);
  const verified = active.filter((i) => i.status === "verified" || i.status === "not_applicable").length;
  const verifiedRefs = refs.filter((r) => r.status === "verified").length;

  return <div className="space-y-4">
    <header className="rounded-lg border bg-card p-5 space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold" data-testid="text-person-name">{person.name}</h2>
          <p className="text-sm text-muted-foreground">{person.email} · {person.roleApplied}</p>
        </div>
        <HrStatus status={person.stage} testId="status-person-stage" />
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-sm">
        <Stat label="Checklist verified" value={`${verified} / ${active.length}`} />
        <Stat label="References verified" value={`${verifiedRefs} / ${person.referenceRequirement}`} />
        <Stat label="Retain until" value={fmtDate(person.retentionUntil, "Not set")} />
      </div>
      <p className="text-xs text-muted-foreground">Counts show manager verification only. They are not a decision that this person is cleared to work.</p>
      <PersonActions person={person} />
      <Button variant="outline" onClick={() => setTab("documents")} data-testid="button-open-personnel-documents">Upload documents</Button>
    </header>

    <Tabs value={tab} onValueChange={setTab}>
      <TabsList className="flex-wrap h-auto">
        <TabsTrigger value="checklist" data-testid="tab-checklist">Checklist</TabsTrigger>
        <TabsTrigger value="documents" data-testid="tab-personnel-documents">Documents</TabsTrigger>
        <TabsTrigger value="application" data-testid="tab-application">Application</TabsTrigger>
        <TabsTrigger value="references" data-testid="tab-references">References ({refs.length})</TabsTrigger>
        <TabsTrigger value="history" data-testid="tab-history">History</TabsTrigger>
      </TabsList>
      <TabsContent value="checklist" className="space-y-3">
        <div className="flex flex-wrap gap-2">
          <Button size="sm" onClick={() => setAdding(true)} data-testid="button-add-item"><Plus className="w-4 h-4 mr-1" />Add item</Button>
          <Button size="sm" variant="outline" onClick={() => exportCsv(person, items)} data-testid="button-export-csv"><Download className="w-4 h-4 mr-1" />Export CSV</Button>
          <Button size="sm" variant="outline" onClick={() => setExporting(true)} data-testid="button-download-submitted-forms"><FileDown className="w-4 h-4 mr-1" />Download submitted forms</Button>
          <Button size="sm" variant="outline" onClick={() => printChecklist(person, items)} data-testid="button-print-checklist"><Printer className="w-4 h-4 mr-1" />Print checklist</Button>
          <label className="flex items-center gap-2 text-xs ml-auto"><Checkbox checked={showArchived} onCheckedChange={(v) => setShowArchived(v === true)} data-testid="checkbox-show-archived" />Show archived</label>
        </div>
        <div className="flex flex-wrap gap-2">
          <NativeSelect className="w-auto" value={filter} onChange={(e) => setFilter(e.target.value as ItemFilter)} data-testid="select-item-filter" aria-label="Filter items">
            {ITEM_FILTERS.map((f) => <option key={f.value} value={f.value}>{f.label} ({items.filter((i) => (showArchived || !i.archived) && matchesItemFilter(i, f.value)).length})</option>)}</NativeSelect>
          <NativeSelect className="w-auto" value={phase} onChange={(e) => setPhase(e.target.value as typeof phase)} data-testid="select-item-phase-filter" aria-label="Phase">
            <option value="all">Recruitment and employment</option><option value="recruitment">Recruitment only</option><option value="employment">Employment only</option></NativeSelect>
        </div>
        {(["recruitment", "employment"] as const).filter((ph) => phase === "all" || phase === ph).map((ph) => {
          const list = (showArchived ? items : active).filter((i) => i.phase === ph && matchesItemFilter(i, filter));
          return <section key={ph} className="space-y-3" aria-label={ph}>
            <h3 className="text-sm font-semibold text-muted-foreground uppercase tracking-wider">{ph === "recruitment" ? "Recruitment" : "Employment"} ({list.length})</h3>
            {list.length === 0 ? <p className="rounded-lg border border-dashed p-4 text-center text-sm text-muted-foreground">Nothing matches this filter.</p>
              : list.map((i) => <ItemCard key={i.id} item={i} isOwner={!!meId && person.userId === meId} />)}
          </section>;
        })}
      </TabsContent>
      <TabsContent value="documents"><PersonnelDocuments person={person} /></TabsContent>
      <TabsContent value="application"><ApplicationReadOnly person={person} /></TabsContent>
      <TabsContent value="references"><References person={person} refs={refs} /></TabsContent>
      <TabsContent value="history" className="rounded-lg border bg-card p-5"><PersonHistory person={person} /></TabsContent>
    </Tabs>
    {adding && <ItemEditorDialog personId={person.id} onClose={() => setAdding(false)} />}
    {exporting && <FormExportDialog person={person} items={items} onClose={() => setExporting(false)} />}
  </div>;
}

function Stat({ label, value }: { label: string; value: string }) {
  return <div className="rounded-md bg-muted/40 p-2.5"><p className="text-xs text-muted-foreground">{label}</p><p className="font-medium">{value}</p></div>;
}

function PersonActions({ person }: { person: PersonnelPerson }) {
  const [open, setOpen] = useState<"decision" | "onboard" | "configure" | "email" | null>(null);
  const [share, setShare] = useState<string | null>(null);
  const rotate = useHrCommand();
  const { refresh } = useHr();
  const isApplicant = !person.userId && person.stage !== "employee";
  const closed = ["withdrawn", "rejected", "archived"].includes(person.stage);
  return <div className="flex flex-wrap gap-2">
    {!closed && <Button size="sm" variant="outline" onClick={() => setOpen("email")} data-testid="button-email-person">
      <Mail className="w-4 h-4 mr-1" />{isApplicant ? "Email application link" : "Email paperwork reminder"}</Button>}
    {isApplicant && <Button size="sm" variant="outline" disabled={rotate.busy} data-testid="button-rotate-invite"
      onClick={async () => { const r = await rotate.exec({ action: "rotate_invite", id: person.id }); if (r?.shareUrl) setShare(r.shareUrl); }}>
      <Link2 className="w-4 h-4 mr-1" />{rotate.busy ? "Creating…" : "New applicant link"}</Button>}
    {isApplicant && <Button size="sm" variant="outline" onClick={() => setOpen("decision")} data-testid="button-decision"><Gavel className="w-4 h-4 mr-1" />Record decision</Button>}
    {isApplicant && person.stage === "accepted" && <Button size="sm" onClick={() => setOpen("onboard")} data-testid="button-onboard"><UserPlus className="w-4 h-4 mr-1" />Create staff account</Button>}
    <Button size="sm" variant="outline" onClick={() => setOpen("configure")} data-testid="button-configure-person"><Settings2 className="w-4 h-4 mr-1" />Settings</Button>
    {person.inviteExpiresAt && <span className="text-xs text-muted-foreground self-center">Link expires {fmtDate(person.inviteExpiresAt)}</span>}
    <ErrorLine error={rotate.error} />
    {open === "decision" && <DecisionDialog person={person} onClose={() => setOpen(null)} />}
    {open === "onboard" && <OnboardDialog person={person} onClose={() => setOpen(null)} />}
    {open === "configure" && <ConfigureDialog person={person} onClose={() => setOpen(null)} />}
    {open === "email" && <EmailDialog kind={isApplicant ? "applicant_invite" : "paperwork_reminder"} targetId={person.id}
      title={isApplicant ? `Email an application link to ${person.name}` : `Email a paperwork reminder to ${person.name}`}
      onClose={() => setOpen(null)} onSent={refresh} />}
    <ShareUrlDialog url={share} title="New applicant link" onClose={() => setShare(null)} />
  </div>;
}

const DECISIONS = Object.values(PersonnelCommandDecision);
const DECISION_TEXT: Record<string, string> = {
  corrections: "Ask for corrections — reopens the application for the applicant to edit",
  offered: "Conditional offer — subject to checks and references",
  accepted: "Accepted — the applicant has accepted; checks still need verifying",
  rejected: "Not progressing",
  archived: "Archive — close the record",
};
function DecisionDialog({ person, onClose }: { person: PersonnelPerson; onClose: () => void }) {
  const cmd = useHrCommand();
  const [decision, setDecision] = useState<PersonnelCommandDecision>("offered");
  const [notes, setNotes] = useState(person.interviewNotes);
  return <Dialog open onOpenChange={(o) => !o && !cmd.busy && onClose()}>
    <DialogContent className="max-w-lg"><DialogHeader><DialogTitle>Record decision for {person.name}</DialogTitle>
      <DialogDescription>Record your interview notes and reasons. This decision is yours — the app does not score or recommend.</DialogDescription></DialogHeader>
      <div className="space-y-3">
        <NativeSelect value={decision} onChange={(e) => setDecision(e.target.value as PersonnelCommandDecision)} data-testid="select-decision">
          {DECISIONS.map((d) => <option key={d} value={d} disabled={d === "accepted" && person.stage !== "offered"}>{DECISION_TEXT[d] ?? d}{d === "accepted" && person.stage !== "offered" ? " (make an offer first)" : ""}</option>)}</NativeSelect>
        {decision === "corrections" && <p className="text-xs text-muted-foreground">The applicant will see these notes as the correction request. Other decision notes stay internal.</p>}
        <Label htmlFor="dec-notes">Interview notes and reasons (required)</Label>
        <Textarea id="dec-notes" rows={6} maxLength={12000} value={notes} onChange={(e) => setNotes(e.target.value)} data-testid="input-decision-notes" />
        <ErrorLine error={cmd.error} />
      </div>
      <DialogFooter><Button variant="outline" onClick={onClose} disabled={cmd.busy}>Cancel</Button>
        <Button disabled={!notes.trim() || cmd.busy} data-testid="button-confirm-decision"
          onClick={async () => { if (await cmd.exec({ action: "decision", id: person.id, revision: person.revision, decision, notes: notes.trim() })) onClose(); }}>{cmd.busy ? "Saving…" : "Record decision"}</Button></DialogFooter>
    </DialogContent>
  </Dialog>;
}

function OnboardDialog({ person, onClose }: { person: PersonnelPerson; onClose: () => void }) {
  const cmd = useHrCommand();
  const { ws } = useHr();
  const verifiedRefs = ws.references.filter((r) => r.personId === person.id && r.status === "verified").length;
  const refsShort = verifiedRefs < person.referenceRequirement;
  const [ok, setOk] = useState(false);
  const [code, setCode] = useState<string | null>(null);
  const [oneTimePin, setOneTimePin] = useState<string | null>(null);
  return <Dialog open onOpenChange={(o) => !o && !cmd.busy && onClose()}>
    <DialogContent><DialogHeader><DialogTitle>{code ? "Staff account created" : `Create staff account for ${person.name}?`}</DialogTitle>
      <DialogDescription>{code ? "Give these sign-in details to the new starter in person. Nothing has been emailed." : "This creates a sign-in and adds employment checklist items. It does not assign any clients or confirm they are cleared to work."}</DialogDescription></DialogHeader>
      {code ? <div className="rounded-md border bg-muted/40 p-4 text-sm space-y-1">
        <p>Staff code: <strong className="font-mono" data-testid="text-new-staff-code">{code}</strong></p>
        <p>One-time PIN: <strong className="font-mono">{oneTimePin ?? "shown once to the manager"}</strong> — they must change it on first sign in.</p>
      </div> : refsShort ? <p role="alert" className="text-sm rounded-md border border-amber-200 bg-amber-50 p-3 text-amber-900" data-testid="text-onboard-refs-short">{verifiedRefs} of {person.referenceRequirement} required references are verified. Verify the remaining references (or change the requirement in Settings with a recorded reason) before creating an account.</p>
      : <label className="flex gap-2 text-sm"><Checkbox checked={ok} onCheckedChange={(v) => setOk(v === true)} data-testid="checkbox-confirm-onboard" />I will not schedule care until required checks are verified by a manager.</label>}
      <ErrorLine error={cmd.error} />
      <DialogFooter>{code ? <Button onClick={onClose}>Done</Button> : <>
        <Button variant="outline" onClick={onClose} disabled={cmd.busy}>Cancel</Button>
        <Button disabled={!ok || refsShort || cmd.busy} data-testid="button-confirm-onboard"
          onClick={async () => { const r = await cmd.exec({ action: "onboard", id: person.id, revision: person.revision }) as { staffCode?: string | null; oneTimePin?: string | null } | null; if (r) { setCode(r.staffCode ?? "(see Staff Management)"); setOneTimePin(r.oneTimePin ?? null); } }}>{cmd.busy ? "Creating…" : "Create account"}</Button></>}
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}

function ConfigureDialog({ person, onClose }: { person: PersonnelPerson; onClose: () => void }) {
  const cmd = useHrCommand();
  const [req, setReq] = useState(String(person.referenceRequirement));
  const [policy, setPolicy] = useState(person.referencePolicy);
  const [until, setUntil] = useState(toDateInput(person.retentionUntil));
  return <Dialog open onOpenChange={(o) => !o && !cmd.busy && onClose()}>
    <DialogContent><DialogHeader><DialogTitle>Record settings</DialogTitle><DialogDescription>References required and how long this file is kept.</DialogDescription></DialogHeader>
      <div className="space-y-3">
        <div className="space-y-1.5"><Label htmlFor="cf-req">References required (0–10)</Label><Input id="cf-req" type="number" min={0} max={10} value={req} onChange={(e) => setReq(e.target.value)} data-testid="input-reference-requirement" /></div>
        <div className="space-y-1.5"><Label htmlFor="cf-pol">Reference policy</Label><Textarea id="cf-pol" maxLength={2000} value={policy} placeholder="e.g. Most recent employer plus last care employer; character reference only where no work history" onChange={(e) => setPolicy(e.target.value)} data-testid="input-reference-policy" /></div>
        <div className="space-y-1.5"><Label htmlFor="cf-ret">Retain file until</Label><Input id="cf-ret" type="date" value={until} onChange={(e) => setUntil(e.target.value)} data-testid="input-person-retention" /></div>
        <ErrorLine error={cmd.error} />
      </div>
      <DialogFooter><Button variant="outline" onClick={onClose} disabled={cmd.busy}>Cancel</Button>
        <Button disabled={cmd.busy || !(Number(req) >= 0 && Number(req) <= 10)} data-testid="button-save-configure"
          onClick={async () => { if (await cmd.exec({ action: "configure_person", id: person.id, revision: person.revision, referenceRequirement: Math.round(Number(req)), referencePolicy: policy, retentionUntil: until || null })) onClose(); }}>{cmd.busy ? "Saving…" : "Save"}</Button></DialogFooter>
    </DialogContent>
  </Dialog>;
}

function ApplicationReadOnly({ person }: { person: PersonnelPerson }) {
  const a = person.application;
  const copies = person.history.filter((h) => h.snapshot);
  return <div className="rounded-lg border bg-card p-5 space-y-4 text-sm">
    {!a ? <p className="text-muted-foreground">No application submitted yet. Unsubmitted drafts are private to the applicant.</p> : <>
      <p className="text-muted-foreground">Latest submitted copy. Any unfinished corrections remain private until the applicant submits them.</p>
      {APP_FIELDS.map((f) => <div key={f.key}><p className="text-xs font-medium text-muted-foreground">{f.label}</p><p className="whitespace-pre-wrap">{a[f.key] || "—"}</p></div>)}
      <p className="text-xs">Declaration: {a.declaration ? "confirmed by applicant" : "not confirmed"}</p>
    </>}
    {person.interviewNotes && <div><p className="text-xs font-medium text-muted-foreground">Interview and decision notes</p><p className="whitespace-pre-wrap">{person.interviewNotes}</p></div>}
    {copies.length > 0 && <div className="space-y-2"><p className="text-xs font-medium text-muted-foreground">Submitted copies (unchangeable)</p>
      {copies.map((h, i) => <Collapsible key={i}><CollapsibleTrigger className="text-xs text-primary hover:underline" data-testid={`button-snapshot-${i}`}>{h.action.replace(/_/g, " ")} · {new Date(h.at).toLocaleString("en-GB")}</CollapsibleTrigger>
        <CollapsibleContent className="mt-2 rounded-md bg-muted/30 p-3 space-y-2">{APP_FIELDS.map((f) => <div key={f.key}><p className="text-xs text-muted-foreground">{f.label}</p><p className="whitespace-pre-wrap">{h.snapshot?.[f.key] || "—"}</p></div>)}</CollapsibleContent></Collapsible>)}
    </div>}
  </div>;
}

function PersonHistory({ person }: { person: PersonnelPerson }) {
  if (!person.history.length) return <p className="text-sm text-muted-foreground">No history yet.</p>;
  return <HistoryList history={person.history} />;
}

function References({ person, refs }: { person: PersonnelPerson; refs: PersonnelReference[] }) {
  const create = useHrCommand();
  const [f, setF] = useState({ name: "", email: "", relationship: "" });
  const [share, setShare] = useState<string | null>(null);
  const [verifying, setVerifying] = useState<PersonnelReference | null>(null);
  const [revoking, setRevoking] = useState<PersonnelReference | null>(null);
  const [emailing, setEmailing] = useState<PersonnelReference | null>(null);
  const { refresh } = useHr();
  const closed = ["withdrawn", "rejected", "archived"].includes(person.stage);
  return <div className="space-y-4">
    {person.referencePolicy && <p className="text-sm rounded-md bg-muted/40 p-3">{person.referencePolicy}</p>}
    {refs.map((r) => <div key={r.id} className="rounded-lg border bg-card p-4 space-y-2 text-sm" data-testid={`card-reference-${r.id}`}>
      <div className="flex flex-wrap justify-between gap-2"><div><p className="font-medium">{r.name}</p><p className="text-xs text-muted-foreground">{r.relationship} · {r.email} · link expires {fmtDate(r.expiresAt)}</p></div><HrStatus status={r.status} /></div>
      {r.response && <dl className="grid gap-2 rounded-md bg-muted/30 p-3">
        {([["Dates employed", r.response.employmentDates], ["Role", r.response.role], ["Reason for leaving", r.response.reasonForLeaving], ["Comments", r.response.comments]] as const).map(([k, v]) => <div key={k}><dt className="text-xs text-muted-foreground">{k}</dt><dd className="whitespace-pre-wrap">{v}</dd></div>)}
        <p className="text-xs">Referee declaration: {r.response.declaration ? "confirmed" : "not confirmed"}</p></dl>}
      {r.verifiedAt && <p className="text-xs text-emerald-800">Verified by {r.verifiedBy} on {fmtDate(r.verifiedAt)}: {r.verificationNotes}</p>}
      <div className="flex gap-2">
        {!closed && !r.response && r.status === "requested" && <Button size="sm" variant="outline" onClick={() => setEmailing(r)} data-testid={`button-email-reference-${r.id}`}><Mail className="w-4 h-4 mr-1" />Email request</Button>}
        {r.response && r.status !== "verified" && <Button size="sm" variant="outline" onClick={() => setVerifying(r)} data-testid={`button-verify-reference-${r.id}`}>Verify</Button>}
        {r.status !== "verified" && r.status !== "revoked" && <Button size="sm" variant="ghost" className="text-destructive" onClick={() => setRevoking(r)} data-testid={`button-revoke-reference-${r.id}`}>Revoke link</Button>}
      </div>
    </div>)}
    <form className="rounded-lg border border-dashed p-4 grid sm:grid-cols-3 gap-2" onSubmit={async (e) => {
      e.preventDefault();
      const r = await create.exec({ action: "create_reference", personId: person.id, name: f.name.trim(), email: f.email.trim(), relationship: f.relationship.trim() });
      if (r) { setShare(r.shareUrl); setF({ name: "", email: "", relationship: "" }); }
    }}>
      <p className="sm:col-span-3 text-sm font-medium">Request a reference</p>
      <Input placeholder="Referee name" value={f.name} maxLength={200} onChange={(e) => setF({ ...f, name: e.target.value })} required data-testid="input-ref-name" />
      <Input placeholder="Referee email" type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} required data-testid="input-ref-email" />
      <Input placeholder="Relationship (e.g. line manager)" value={f.relationship} maxLength={500} onChange={(e) => setF({ ...f, relationship: e.target.value })} required data-testid="input-ref-relationship" />
      <div className="sm:col-span-3 flex flex-wrap items-center gap-3"><Button size="sm" type="submit" disabled={create.busy} data-testid="button-create-reference">{create.busy ? "Creating…" : "Create referee link"}</Button>
        <span className="text-xs text-muted-foreground">You'll get a link to send yourself. To email it instead, use Email request on the reference and check the preview first. Confirm the referee's identity independently.</span></div>
      <div className="sm:col-span-3"><ErrorLine error={create.error} /></div>
    </form>
    <ShareUrlDialog url={share} title="Referee link" onClose={() => setShare(null)} />
    {verifying && <RefDialog kind="verify" r={verifying} onClose={() => setVerifying(null)} />}
    {revoking && <RefDialog kind="revoke" r={revoking} onClose={() => setRevoking(null)} />}
    {emailing && <EmailDialog kind="referee_request" targetId={emailing.id} title={`Email a reference request to ${emailing.name}`}
      onClose={() => setEmailing(null)} onSent={refresh} />}
  </div>;
}

function RefDialog({ kind, r, onClose }: { kind: "verify" | "revoke"; r: PersonnelReference; onClose: () => void }) {
  const cmd = useHrCommand();
  const [notes, setNotes] = useState("");
  const verify = kind === "verify";
  return <Dialog open onOpenChange={(o) => !o && !cmd.busy && onClose()}>
    <DialogContent><DialogHeader><DialogTitle>{verify ? `Verify reference from ${r.name}` : `Revoke link for ${r.name}?`}</DialogTitle>
      <DialogDescription>{verify ? "Record how you confirmed the referee is genuine (e.g. phoned the employer's switchboard) and that the content is satisfactory." : "The referee will no longer be able to open or submit the form."}</DialogDescription></DialogHeader>
      <Textarea placeholder={verify ? "Verification notes (required)" : "Reason (optional)"} value={notes} maxLength={12000} onChange={(e) => setNotes(e.target.value)} data-testid="input-reference-notes" />
      <ErrorLine error={cmd.error} />
      <DialogFooter><Button variant="outline" onClick={onClose} disabled={cmd.busy}>Cancel</Button>
        <Button variant={verify ? "default" : "destructive"} disabled={(verify && !notes.trim()) || cmd.busy} data-testid="button-confirm-reference"
          onClick={async () => { if (await cmd.exec({ action: verify ? "verify_reference" : "revoke_reference", id: r.id, notes: notes.trim() })) onClose(); }}>{cmd.busy ? "Saving…" : verify ? "Mark verified" : "Revoke"}</Button></DialogFooter>
    </DialogContent>
  </Dialog>;
}

type ItemLite = { id: number; title: string; category: string; status: string; expiryDate: string | null; verifiedAt: string | null; verifiedBy: string | null; archived: boolean };
const csvCell = (v: string | number | null) => { const s = v == null ? "" : String(v); return /^[=+\-@]/.test(s) ? `"'${s.replace(/"/g, '""')}"` : `"${s.replace(/"/g, '""')}"`; };

function exportCsv(person: PersonnelPerson, items: ItemLite[]) {
  // Summary only: no response text, references, documents or health data.
  const rows = [["id", "title", "status", "due", "verified_at", "verified_by"], ...items.filter((i) => !i.archived).map((i) => [i.id, i.title, i.status, i.expiryDate ?? "", i.verifiedAt ?? "", i.verifiedBy ?? ""])];
  const blob = new Blob([rows.map((r) => r.map(csvCell).join(",")).join("\n")], { type: "text/csv" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a"); a.href = url; a.download = `checklist-${person.id}.csv`; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c] as string));
function printChecklist(person: PersonnelPerson, items: ItemLite[]) {
  const w = window.open("", "_blank", "noopener=no,width=900,height=700");
  if (!w) return;
  const rows = items.filter((i) => !i.archived).map((i) => `<tr><td>${esc(i.title)}</td><td>${esc(catLabel(i.category))}</td><td>${esc(i.status.replace(/_/g, " "))}</td><td>${esc(fmtDate(i.expiryDate))}</td><td>${esc(i.verifiedBy ?? "")} ${esc(fmtDate(i.verifiedAt, ""))}</td></tr>`).join("");
  w.document.write(`<!doctype html><title>Checklist</title><style>body{font:13px system-ui;margin:32px;color:#1e293b}table{border-collapse:collapse;width:100%}td,th{border:1px solid #cbd5e1;padding:6px;text-align:left}p{color:#475569}</style>
<h1>Recruitment and employment checklist</h1><p>${esc(person.name)} — ${esc(person.roleApplied)} — printed ${esc(new Date().toLocaleDateString("en-GB"))}</p>
<table><thead><tr><th>Item</th><th>Category</th><th>Status</th><th>Due / expiry</th><th>Verified</th></tr></thead><tbody>${rows}</tbody></table>
<p>Summary only. Responses, references, documents and health information are excluded. Status reflects manager verification only and is not a clearance to work.</p>`);
  w.document.close(); w.focus(); w.print();
}
