import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import type { customFetch, PersonnelCommand, PersonnelResult, PersonnelWorkspace } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import { Copy, Scale } from "lucide-react";
import { errorMessage, errorStatus } from "@/components/staff-portal/shared";

export type HrMode = "manager" | "staff" | "applicant";
export type RequestOpts = Parameters<typeof customFetch>[1];
export type HrCommand = Omit<PersonnelCommand, "requestId">;

interface HrCtx {
  ws: PersonnelWorkspace;
  mode: HrMode;
  meId: string | null;
  requestOpts?: RequestOpts;
  run: (cmd: HrCommand, requestId: string) => Promise<PersonnelResult>;
  refresh: () => void;
}

const Ctx = createContext<HrCtx | null>(null);
export function HrProvider({ value, children }: { value: HrCtx; children: ReactNode }) {
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
export function useHr() {
  const c = useContext(Ctx);
  if (!c) throw new Error("useHr outside HrProvider");
  return c;
}

/** Runs a personnel command with a requestId that survives retries and resets only once the intent is settled. */
export function useHrCommand() {
  const { run } = useHr();
  const rid = useRef<string>(crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [conflict, setConflict] = useState(false);
  async function exec(cmd: HrCommand): Promise<PersonnelResult | null> {
    setBusy(true); setError(""); setConflict(false);
    try {
      const r = await run(cmd, rid.current);
      rid.current = crypto.randomUUID();
      return r;
    } catch (e) {
      const s = errorStatus(e);
      // Definitive client errors close the intent; network/server errors keep the same id for a safe retry.
      if (s && s >= 400 && s < 500 && s !== 408 && s !== 429) rid.current = crypto.randomUUID();
      if (s === 409) setConflict(true);
      setError(s === 409 ? "This record changed since you opened it. Your text is kept — reload to see the latest, then reapply." : s === 403 ? "You no longer have permission for this action." : errorMessage(e, "Could not save. Your changes are kept — try again."));
      return null;
    } finally { setBusy(false); }
  }
  return { exec, busy, error, conflict, clearError: () => { setError(""); setConflict(false); } };
}

export function readFragmentToken(): string {
  const h = window.location.hash.replace(/^#/, "");
  if (!h) return "";
  if (h.includes("=")) return new URLSearchParams(h).get("token") ?? "";
  return decodeURIComponent(h);
}

export function useFragmentToken() {
  const [token, setToken] = useState(readFragmentToken);
  useEffect(() => {
    const on = () => setToken(readFragmentToken());
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  return token;
}

export const CATEGORY_LABELS: Record<string, string> = {
  identity: "Identity", right_to_work: "Right to work", dbs: "DBS check", qualification: "Qualification",
  registration: "Professional registration", reference: "Reference", contract: "Contract", policy: "Policy acknowledgement",
  emergency_contact: "Emergency contact", induction: "Induction", training: "Training", competency: "Competency",
  supervision: "Supervision", appraisal: "Appraisal", other: "Other",
  personal_details: "Personal details", employment_details: "Employment details", declarations: "Declarations",
};
export const catLabel = (c: string) => CATEGORY_LABELS[c] ?? c.replace(/_/g, " ");

const STATUS: Record<string, { label: string; cls: string }> = {
  missing: { label: "Missing", cls: "bg-rose-50 text-rose-800 border-rose-200" },
  requested: { label: "Requested", cls: "bg-amber-50 text-amber-800 border-amber-200" },
  received: { label: "Received — unchecked", cls: "bg-sky-50 text-sky-800 border-sky-200" },
  awaiting_verification: { label: "Awaiting verification", cls: "bg-indigo-50 text-indigo-800 border-indigo-200" },
  verified: { label: "Verified by manager", cls: "bg-emerald-50 text-emerald-800 border-emerald-200" },
  not_applicable: { label: "Not applicable", cls: "bg-muted text-muted-foreground border-border" },
  expired: { label: "Expired", cls: "bg-rose-100 text-rose-900 border-rose-300" },
  clean: { label: "Clean", cls: "bg-emerald-50 text-emerald-800 border-emerald-200" },
  scanning: { label: "Checking file", cls: "bg-amber-50 text-amber-800 border-amber-200" },
  removal_pending: { label: "Being removed", cls: "bg-muted text-muted-foreground border-border" },
  employee: { label: "Employee", cls: "bg-emerald-50 text-emerald-800 border-emerald-200" },
  offered: { label: "Offered (conditional)", cls: "bg-indigo-50 text-indigo-800 border-indigo-200" },
  corrections: { label: "Corrections requested", cls: "bg-amber-50 text-amber-800 border-amber-200" },
  pending: { label: "Scan pending", cls: "bg-amber-50 text-amber-800 border-amber-200" },
  quarantined: { label: "Quarantined", cls: "bg-rose-100 text-rose-900 border-rose-300" },
  rejected: { label: "Rejected", cls: "bg-rose-100 text-rose-900 border-rose-300" },
  error: { label: "Scan failed", cls: "bg-rose-50 text-rose-800 border-rose-200" },
  submitted: { label: "Submitted", cls: "bg-sky-50 text-sky-800 border-sky-200" },
  revoked: { label: "Revoked", cls: "bg-muted text-muted-foreground border-border" },
};
export function HrStatus({ status, testId }: { status: string; testId?: string }) {
  const s = STATUS[status] ?? { label: status.replace(/_/g, " "), cls: "bg-muted text-foreground border-border" };
  return <span data-testid={testId} className={cn("inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium whitespace-nowrap", s.cls)}>{s.label}</span>;
}

export const LOCKED_STAGES = new Set(["submitted", "offered", "accepted", "rejected", "archived", "withdrawn", "onboarded", "employed", "staff", "employee"]);

export function NativeSelect({ className, ...p }: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...p} className={cn("h-9 w-full rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", className)} />;
}

export function ErrorLine({ error, onReload }: { error: string; onReload?: () => void }) {
  if (!error) return null;
  return <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-destructive">
    <span>{error}</span>
    {onReload && <Button type="button" size="sm" variant="outline" onClick={onReload}>Reload latest</Button>}
  </div>;
}

export function ShareUrlDialog({ url, title, onClose }: { url: string | null; title: string; onClose: () => void }) {
  const { toast } = useToast();
  return <Dialog open={!!url} onOpenChange={(o) => { if (!o) onClose(); }}>
    <DialogContent className="max-w-lg">
      <DialogHeader><DialogTitle>{title}</DialogTitle>
        <DialogDescription>Nothing has been emailed. Copy this private link and send it yourself through a channel you trust. It is shown once — anyone holding it can open the form until it expires or is replaced.</DialogDescription></DialogHeader>
      <div className="flex gap-2">
        <Input readOnly value={url ?? ""} className="font-mono text-xs" data-testid="input-share-url" onFocus={(e) => e.currentTarget.select()} />
        <Button variant="outline" data-testid="button-copy-share-url" onClick={() => url && navigator.clipboard.writeText(url).then(() => toast({ title: "Link copied" }), () => toast({ title: "Copy failed — select and copy manually", variant: "destructive" }))}><Copy className="w-4 h-4" /></Button>
      </div>
      <DialogFooter><Button onClick={onClose} data-testid="button-close-share-url">I've copied it</Button></DialogFooter>
    </DialogContent>
  </Dialog>;
}

export function Reg19Notice({ compact }: { compact?: boolean }) {
  return <div className="flex gap-3 rounded-lg border border-slate-200 bg-slate-50 p-4 text-xs text-muted-foreground" data-testid="text-reg19-notice">
    <Scale className="w-4 h-4 shrink-0 mt-0.5 text-slate-500" />
    <div className="space-y-1">
      <p>Recruitment records here support the checks described in CQC Regulation 19 (Fit and proper persons employed) and Schedule 3 of the Health and Social Care Act 2008 (Regulated Activities) Regulations 2014.</p>
      {!compact && <p>This tool does not decide whether anyone is cleared to work or medically fit. Every check must be verified by a named manager against original evidence. It is not legal advice — confirm requirements with current CQC guidance and your own advisers.</p>}
    </div>
  </div>;
}

export function fmtDate(v: string | null | undefined, fallback = "—") {
  if (!v) return fallback;
  const d = new Date(v);
  return isNaN(d.getTime()) ? v : d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}
export const toDateInput = (v: string | null | undefined) => (v ? v.slice(0, 10) : "");

export type ItemFilter = "all" | "outstanding" | "renewals" | "expired" | "retention";
export const ITEM_FILTERS: { value: ItemFilter; label: string }[] = [
  { value: "all", label: "All items" }, { value: "outstanding", label: "Outstanding" },
  { value: "renewals", label: "Renewals due in 30 days" }, { value: "expired", label: "Expired" }, { value: "retention", label: "Retention review due" },
];
const DAY = 86400000;
const startOfToday = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d.getTime(); };
export function matchesItemFilter(i: { status: string; expiryDate: string | null; retentionUntil: string | null; archived: boolean }, f: ItemFilter): boolean {
  const today = startOfToday();
  const exp = i.expiryDate ? new Date(i.expiryDate).getTime() : NaN;
  switch (f) {
    case "all": return true;
    case "outstanding": return !i.archived && !["verified", "not_applicable"].includes(i.status);
    case "renewals": return !i.archived && !isNaN(exp) && exp >= today && exp <= today + 30 * DAY;
    case "expired": return !i.archived && (i.status === "expired" || (!isNaN(exp) && exp < today));
    case "retention": { const r = i.retentionUntil ? new Date(i.retentionUntil).getTime() : NaN; return !isNaN(r) && r <= today + 30 * DAY; }
  }
}
