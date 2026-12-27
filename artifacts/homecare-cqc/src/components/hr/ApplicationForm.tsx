import { useState } from "react";
import type { PersonnelApplication, PersonnelPerson } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { Lock } from "lucide-react";
import { useHrCommand, ErrorLine, LOCKED_STAGES, useHr } from "./core";

const EMPTY: PersonnelApplication = { phone: "", address: "", qualifications: "", experience: "", employmentHistory: "", gapExplanation: "", referees: "", declaration: false };

type TextKey = Exclude<keyof PersonnelApplication, "declaration">;
export const APP_FIELDS: { key: TextKey; label: string; hint: string; rows: number; max: number }[] = [
  { key: "phone", label: "Phone number", hint: "", rows: 1, max: 80 },
  { key: "address", label: "Current address", hint: "Include postcode.", rows: 2, max: 1000 },
  { key: "qualifications", label: "Qualifications and training", hint: "Name, awarding body and year. For example: Level 2 Diploma in Care, 2021.", rows: 3, max: 8000 },
  { key: "experience", label: "Relevant experience", hint: "Care or support work, paid or unpaid, and what you did day to day.", rows: 4, max: 8000 },
  { key: "employmentHistory", label: "Full employment history", hint: "Most recent first. For each role give employer, job title, start and end month/year, and reason for leaving. Include education and unpaid work.", rows: 7, max: 12000 },
  { key: "gapExplanation", label: "Gaps in employment", hint: "Explain any gap of a month or more (e.g. caring for family, study, travel, looking for work). You do not need to give medical detail.", rows: 3, max: 4000 },
  { key: "referees", label: "Referees", hint: "At least two. Include your most recent employer, and any previous employer where you worked with children or vulnerable adults. Give name, organisation, relationship, email and phone.", rows: 4, max: 4000 },
];

export function ApplicationForm({ person }: { person: PersonnelPerson }) {
  const { mode } = useHr();
  const { toast } = useToast();
  const cmd = useHrCommand();
  const [a, setA] = useState<PersonnelApplication>(person.application ?? EMPTY);
  const [base, setBase] = useState(person.revision);
  const [dirty, setDirty] = useState(false);
  const [confirm, setConfirm] = useState<"submit" | "withdraw" | null>(null);
  const [withdrawNotes, setWithdrawNotes] = useState("");
  const editable = mode !== "manager" && (person.stage === "employee"
    ? !person.history.some(h => h.action === "submit_application")
    : !LOCKED_STAGES.has(person.stage));
  const canWithdraw = mode !== "manager" && !["withdrawn", "rejected", "archived", "onboarded", "accepted", "employee"].includes(person.stage);
  const complete = APP_FIELDS.every((f) => f.key === "gapExplanation" || a[f.key].trim()) && a.declaration;
  const correction = [...person.history].reverse().find((h) => h.action === "corrections_requested");
  const set = (k: keyof PersonnelApplication, v: string | boolean) => { setA((p) => ({ ...p, [k]: v })); setDirty(true); };

  async function go(action: "save_application" | "submit_application" | "withdraw") {
    const r = await cmd.exec(action === "withdraw" ? { action, id: person.id, revision: base, notes: withdrawNotes.trim() } : { action, id: person.id, revision: base, application: a });
    setConfirm(null);
    if (r) {
      const p = r.workspace.people.find((x) => x.id === person.id);
      if (p) setBase(p.revision);
      setDirty(false);
      toast({ title: action === "save_application" ? "Draft saved" : action === "submit_application" ? "Application submitted" : "Application withdrawn" });
    }
  }
  function reload() { setA(person.application ?? EMPTY); setBase(person.revision); setDirty(false); cmd.clearError(); }

  return <section className="rounded-lg border bg-card" aria-labelledby="app-h">
    <div className="p-5 border-b flex flex-wrap items-center justify-between gap-2">
      <div><h2 id="app-h" className="font-semibold">Application for {person.roleApplied}</h2>
        <p className="text-xs text-muted-foreground">Do not include health conditions or medical history here.</p></div>
      {!editable && <span className="text-xs text-muted-foreground flex items-center gap-1"><Lock className="w-3 h-3" />Read only</span>}
    </div>
    {person.stage === "corrections" && editable && <div className="mx-5 mt-4 rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900" data-testid="text-corrections-requested">
      <p>Your manager asked for corrections. Update your answers and submit again.</p>
      {correction?.notes && <p className="mt-1 whitespace-pre-wrap">"{correction.notes}"</p>}
    </div>}
    <div className="p-5 grid gap-4">
      {APP_FIELDS.map((f) => <div key={f.key} className="space-y-1.5">
        <Label htmlFor={`app-${f.key}`}>{f.label}{f.key === "gapExplanation" ? " (if any)" : ""}</Label>
        {f.hint && <p className="text-xs text-muted-foreground">{f.hint}</p>}
        {!editable ? <p className="text-sm whitespace-pre-wrap rounded-md bg-muted/30 p-2.5 min-h-9" data-testid={`text-app-${f.key}`}>{a[f.key] || <span className="text-muted-foreground">Not given</span>}</p>
          : f.rows === 1 ? <Input id={`app-${f.key}`} maxLength={f.max} value={a[f.key]} onChange={(e) => set(f.key, e.target.value)} data-testid={`input-app-${f.key}`} />
          : <Textarea id={`app-${f.key}`} rows={f.rows} maxLength={f.max} value={a[f.key]} onChange={(e) => set(f.key, e.target.value)} data-testid={`input-app-${f.key}`} />}
      </div>)}
      <label className="flex gap-2 items-start text-sm">
        <Checkbox checked={a.declaration} disabled={!editable} onCheckedChange={(v) => set("declaration", v === true)} data-testid="checkbox-app-declaration" />
        <span>I confirm the information is true and complete. I understand that false or missing information may lead to an offer being withdrawn, and that references and checks will be requested.</span>
      </label>
      {editable && <>
        <ErrorLine error={cmd.error} onReload={cmd.conflict ? reload : undefined} />
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" disabled={!dirty || cmd.busy} onClick={() => void go("save_application")} data-testid="button-save-application">{cmd.busy ? "Saving…" : "Save draft"}</Button>
          <Button disabled={!complete || cmd.busy} onClick={() => setConfirm("submit")} data-testid="button-submit-application">Submit application</Button>
        </div>
      </>}
      {canWithdraw && <Button variant="ghost" className="justify-self-start text-destructive" onClick={() => setConfirm("withdraw")} data-testid="button-withdraw">Withdraw my application</Button>}
    </div>
    <Dialog open={!!confirm} onOpenChange={(o) => !o && !cmd.busy && setConfirm(null)}>
      <DialogContent>
        <DialogHeader><DialogTitle>{confirm === "withdraw" ? "Withdraw application?" : "Submit application?"}</DialogTitle>
          <DialogDescription>{confirm === "withdraw" ? "You will no longer be considered for this role. This cannot be undone here." : "A copy is kept exactly as submitted. You can only change it again if a manager asks for corrections."}</DialogDescription></DialogHeader>
        {confirm === "withdraw" && <Textarea placeholder="Reason (optional)" value={withdrawNotes} onChange={(e) => setWithdrawNotes(e.target.value)} data-testid="input-withdraw-notes" />}
        <ErrorLine error={cmd.error} />
        <DialogFooter><Button variant="outline" onClick={() => setConfirm(null)} disabled={cmd.busy}>Go back</Button>
          <Button variant={confirm === "withdraw" ? "destructive" : "default"} disabled={cmd.busy} onClick={() => void go(confirm === "withdraw" ? "withdraw" : "submit_application")} data-testid="button-confirm-application">
            {cmd.busy ? "Sending…" : confirm === "withdraw" ? "Withdraw" : "Submit"}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  </section>;
}
