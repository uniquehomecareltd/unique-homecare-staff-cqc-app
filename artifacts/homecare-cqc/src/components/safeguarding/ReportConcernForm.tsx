import { useState } from "react";
import { useReportSafeguardingConcern, type SafeguardingReportInputConcernType } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { errorMessage } from "@/components/staff-portal/shared";
import { CONCERN_LABELS, CONCERN_TYPES } from "./labels";

const today = () => new Date().toLocaleDateString("en-CA");
const blank = () => ({ occurredOn: today(), location: "", peopleInvolved: "", concernType: "" as SafeguardingReportInputConcernType | "",
  description: "", immediateAction: "" });

/** Raises a safeguarding concern. The requestId stays stable across retries of one submission. */
export function ReportConcernForm({ onReported, onCancel }: { onReported: (r: { id: number; reference: string }) => void; onCancel?: () => void }) {
  const [f, setF] = useState(blank);
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const [error, setError] = useState("");
  const report = useReportSafeguardingConcern();
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((p) => ({ ...p, [k]: v }));
  const ready = f.occurredOn && f.concernType && f.peopleInvolved.trim() && f.description.trim();

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!ready || !f.concernType) { setError("Complete the date, type of concern, who was involved and what happened."); return; }
    setError("");
    try {
      const r = await report.mutateAsync({ data: { ...f, concernType: f.concernType, requestId } });
      setF(blank()); setRequestId(crypto.randomUUID());
      onReported(r);
    } catch (err) { setError(errorMessage(err, "Your report was not confirmed. Press Submit again — it will not create a duplicate.")); }
  }

  return <form onSubmit={submit} className="space-y-4" data-testid="form-safeguarding-report">
    <div className="grid gap-4 sm:grid-cols-2">
      <div className="space-y-1.5"><Label htmlFor="sg-date">Date of concern or incident</Label>
        <Input id="sg-date" type="date" max={today()} value={f.occurredOn} onChange={(e) => set("occurredOn", e.target.value)} required data-testid="input-sg-date" /></div>
      <div className="space-y-1.5"><Label htmlFor="sg-type">Type of concern</Label>
        <select id="sg-type" required value={f.concernType} onChange={(e) => set("concernType", e.target.value as SafeguardingReportInputConcernType)}
          className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm" data-testid="select-sg-type">
          <option value="">Choose…</option>
          {CONCERN_TYPES.map((c) => <option key={c} value={c}>{CONCERN_LABELS[c]}</option>)}
        </select></div>
    </div>
    <div className="space-y-1.5"><Label htmlFor="sg-location">Where did it happen?</Label>
      <Input id="sg-location" value={f.location} maxLength={500} onChange={(e) => set("location", e.target.value)} placeholder="For example, the client's home or the community" data-testid="input-sg-location" /></div>
    <div className="space-y-1.5"><Label htmlFor="sg-people">Who was involved?</Label>
      <Textarea id="sg-people" rows={2} required maxLength={2000} value={f.peopleInvolved} onChange={(e) => set("peopleInvolved", e.target.value)}
        placeholder="The person at risk, anyone alleged to be responsible and any witnesses" data-testid="input-sg-people" /></div>
    <div className="space-y-1.5"><Label htmlFor="sg-description">What happened or what did you see or hear?</Label>
      <Textarea id="sg-description" rows={5} required maxLength={10000} value={f.description} onChange={(e) => set("description", e.target.value)}
        placeholder="Record facts and the person's own words where possible. Do not investigate or question the person yourself." data-testid="input-sg-description" /></div>
    <div className="space-y-1.5"><Label htmlFor="sg-action">What did you do straight away?</Label>
      <Textarea id="sg-action" rows={3} maxLength={5000} value={f.immediateAction} onChange={(e) => set("immediateAction", e.target.value)}
        placeholder="For example, made the person safe, called 999, told the office" data-testid="input-sg-action" /></div>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    <div className="flex flex-wrap gap-2">
      <Button type="submit" disabled={report.isPending} data-testid="button-sg-submit">{report.isPending ? "Submitting…" : "Submit concern"}</Button>
      {onCancel && <Button type="button" variant="outline" onClick={onCancel}>Cancel</Button>}
    </div>
  </form>;
}
