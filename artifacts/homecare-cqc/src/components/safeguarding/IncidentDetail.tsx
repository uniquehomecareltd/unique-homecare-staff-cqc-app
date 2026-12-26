import { useEffect, useState } from "react";
import {
  useUpdateSafeguardingIncident, type SafeguardingIncident, type SafeguardingUpdateInput,
  type SafeguardingUpdateInputStatus, type SafeguardingUpdateInputRiskLevel, type SafeguardingUpdateInputConcernType,
} from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { useToast } from "@/hooks/use-toast";
import { ChevronDown, History } from "lucide-react";
import { errorMessage, errorStatus } from "@/components/staff-portal/shared";
import { SafeguardingFiles } from "./SafeguardingFiles";
import { CONCERN_LABELS, CONCERN_TYPES, RISK_LABELS, RISKS, STATUS_LABELS, STATUSES, fmt } from "./labels";

const select = "flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm";
const fromIncident = (i: SafeguardingIncident): SafeguardingUpdateInput => ({
  revision: i.revision, status: i.status as SafeguardingUpdateInputStatus, riskLevel: i.riskLevel as SafeguardingUpdateInputRiskLevel,
  concernType: i.concernType as SafeguardingUpdateInputConcernType, location: i.location, peopleInvolved: i.peopleInvolved,
  description: i.description, immediateAction: i.immediateAction, localAuthorityReferral: i.localAuthorityReferral,
  cqcNotification: i.cqcNotification, policeNotification: i.policeNotification, otherAgencies: i.otherAgencies,
  managerNotes: i.managerNotes, outcome: i.outcome, note: "",
});

export function IncidentDetail({ incident, onChanged }: { incident: SafeguardingIncident; onChanged: () => void }) {
  const { toast } = useToast();
  const [f, setF] = useState(() => fromIncident(incident));
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState("");
  const update = useUpdateSafeguardingIncident();
  // Adopt fresh server data (e.g. after a document upload) unless the manager has unsaved edits.
  useEffect(() => { if (!dirty) setF(fromIncident(incident)); }, [incident, dirty]);
  const set = <K extends keyof SafeguardingUpdateInput>(k: K, v: SafeguardingUpdateInput[K]) => { setDirty(true); setF((p) => ({ ...p, [k]: v })); };

  async function save() {
    setError("");
    if (f.status === "closed" && !f.outcome.trim()) { setError("Record the outcome before closing this record."); return; }
    try {
      await update.mutateAsync({ id: incident.id, data: { ...f, revision: incident.revision } });
      setDirty(false);
      toast({ title: "Safeguarding record saved" });
      onChanged();
    } catch (e) {
      setError(errorMessage(e, "Changes were not saved. Try again."));
      if (errorStatus(e) === 409) onChanged();
    }
  }
  const field = (k: "localAuthorityReferral" | "cqcNotification" | "policeNotification" | "otherAgencies", title: string, hint: string) =>
    <div className="space-y-1.5"><Label htmlFor={`sg-${k}`}>{title}</Label>
      <Input id={`sg-${k}`} value={f[k]} maxLength={2000} placeholder={hint} onChange={(e) => set(k, e.target.value)} data-testid={`input-sg-${k}`} /></div>;

  return <div className="space-y-6">
    <dl className="grid gap-3 text-sm sm:grid-cols-3">
      <div><dt className="text-muted-foreground">Raised by</dt><dd className="font-medium">{incident.reporterName}</dd></div>
      <div><dt className="text-muted-foreground">Recorded</dt><dd className="font-medium">{fmt(incident.createdAt, true)}</dd></div>
      <div><dt className="text-muted-foreground">Date of concern</dt><dd className="font-medium">{fmt(incident.occurredOn)}</dd></div>
    </dl>

    <section className="space-y-3">
      <h3 className="font-semibold">Status and risk</h3>
      <div className="grid gap-4 sm:grid-cols-3">
        <div className="space-y-1.5"><Label htmlFor="sg-status">Status</Label>
          <select id="sg-status" className={select} value={f.status} onChange={(e) => set("status", e.target.value as SafeguardingUpdateInputStatus)} data-testid="select-sg-status">
            {STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABELS[s].label}</option>)}</select></div>
        <div className="space-y-1.5"><Label htmlFor="sg-risk">Risk level</Label>
          <select id="sg-risk" className={select} value={f.riskLevel} onChange={(e) => set("riskLevel", e.target.value as SafeguardingUpdateInputRiskLevel)} data-testid="select-sg-risk">
            {RISKS.map((r) => <option key={r} value={r}>{RISK_LABELS[r]}</option>)}</select></div>
        <div className="space-y-1.5"><Label htmlFor="sg-edit-type">Type of concern</Label>
          <select id="sg-edit-type" className={select} value={f.concernType} onChange={(e) => set("concernType", e.target.value as SafeguardingUpdateInputConcernType)}>
            {CONCERN_TYPES.map((c) => <option key={c} value={c}>{CONCERN_LABELS[c]}</option>)}</select></div>
      </div>
    </section>

    <section className="space-y-3">
      <h3 className="font-semibold">What was reported</h3>
      <div className="space-y-1.5"><Label htmlFor="sg-edit-location">Location</Label>
        <Input id="sg-edit-location" value={f.location} maxLength={500} onChange={(e) => set("location", e.target.value)} /></div>
      <div className="space-y-1.5"><Label htmlFor="sg-edit-people">People involved</Label>
        <Textarea id="sg-edit-people" rows={2} value={f.peopleInvolved} maxLength={2000} onChange={(e) => set("peopleInvolved", e.target.value)} /></div>
      <div className="space-y-1.5"><Label htmlFor="sg-edit-description">What happened</Label>
        <Textarea id="sg-edit-description" rows={5} value={f.description} maxLength={10000} onChange={(e) => set("description", e.target.value)} /></div>
      <div className="space-y-1.5"><Label htmlFor="sg-edit-action">Immediate action taken</Label>
        <Textarea id="sg-edit-action" rows={3} value={f.immediateAction} maxLength={5000} onChange={(e) => set("immediateAction", e.target.value)} /></div>
    </section>

    <section className="space-y-3">
      <h3 className="font-semibold">Referrals and notifications</h3>
      <p className="text-sm text-muted-foreground">Record the date, contact and reference for each. Leave blank if not made yet, or write why it was not needed.</p>
      <div className="grid gap-4 sm:grid-cols-2">
        {field("localAuthorityReferral", "Local authority safeguarding referral", "Date, team and reference")}
        {field("cqcNotification", "CQC notification", "Date submitted and reference")}
        {field("policeNotification", "Police", "Date and crime or incident number")}
        {field("otherAgencies", "Other agencies or family informed", "For example, GP, social worker, next of kin")}
      </div>
    </section>

    <section className="space-y-3">
      <h3 className="font-semibold">Investigation and outcome</h3>
      <div className="space-y-1.5"><Label htmlFor="sg-notes">Manager notes</Label>
        <Textarea id="sg-notes" rows={4} value={f.managerNotes} maxLength={10000} onChange={(e) => set("managerNotes", e.target.value)} data-testid="input-sg-notes" /></div>
      <div className="space-y-1.5"><Label htmlFor="sg-outcome">Outcome and lessons learned {f.status === "closed" && <span className="text-destructive">(required to close)</span>}</Label>
        <Textarea id="sg-outcome" rows={3} value={f.outcome} maxLength={5000} onChange={(e) => set("outcome", e.target.value)} data-testid="input-sg-outcome" /></div>
      <div className="space-y-1.5"><Label htmlFor="sg-change-note">Note for the history (optional)</Label>
        <Input id="sg-change-note" value={f.note} maxLength={1000} onChange={(e) => set("note", e.target.value)} placeholder="Why this change was made" /></div>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <Button onClick={() => void save()} disabled={update.isPending || !dirty} data-testid="button-sg-save">{update.isPending ? "Saving…" : "Save changes"}</Button>
    </section>

    <section className="space-y-3">
      <h3 className="font-semibold">Documents</h3>
      <p className="text-sm text-muted-foreground">Statements, body maps, referral forms and correspondence. Files are checked for malware before they can be opened and are visible to managers only.</p>
      <SafeguardingFiles incidentId={incident.id} documents={incident.documents} canUpload={incident.status !== "closed"} manager onChanged={onChanged} />
      {incident.status === "closed" && <p className="text-xs text-muted-foreground">Change the status from Closed to add documents.</p>}
    </section>

    <Collapsible>
      <CollapsibleTrigger className="flex items-center gap-2 text-sm font-medium"><History className="w-4 h-4" />History ({incident.history.length})<ChevronDown className="w-4 h-4" /></CollapsibleTrigger>
      <CollapsibleContent>
        <ol className="mt-2 space-y-1.5 border-l pl-4 text-sm">
          {[...incident.history].reverse().map((h, i) => <li key={i}>
            <span className="font-medium">{h.action.replace(/_/g, " ")}</span> · {h.actor} · <span className="text-muted-foreground">{fmt(h.at, true)}</span>
            {h.notes && <p className="text-muted-foreground">{h.notes}</p>}
          </li>)}
        </ol>
      </CollapsibleContent>
    </Collapsible>
  </div>;
}
