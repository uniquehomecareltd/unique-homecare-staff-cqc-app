import { useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useGetSafeguarding, getGetSafeguardingQueryKey, type SafeguardingIncident } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { AlertTriangle, CheckCircle2, FileText, Plus, Search, ShieldAlert } from "lucide-react";
import { ReportConcernForm } from "@/components/safeguarding/ReportConcernForm";
import { IncidentDetail } from "@/components/safeguarding/IncidentDetail";
import { SafeguardingFiles } from "@/components/safeguarding/SafeguardingFiles";
import { CONCERN_LABELS, RISK_LABELS, STATUS_LABELS, STATUSES, fmt, label } from "@/components/safeguarding/labels";
import { cn } from "@/lib/utils";

function StatusPill({ status }: { status: string }) {
  const s = (STATUS_LABELS as Record<string, { label: string; cls: string }>)[status] ?? { label: status, cls: "bg-muted" };
  return <span className={cn("rounded-full border px-2.5 py-0.5 text-xs font-medium", s.cls)}>{s.label}</span>;
}

function UrgentNotice() {
  return <div className="flex gap-3 rounded-lg border border-rose-200 bg-rose-50 p-4 text-sm text-rose-900" role="note">
    <AlertTriangle className="w-5 h-5 shrink-0" />
    <div><p className="font-semibold">If someone is in immediate danger, call 999 first.</p>
      <p>Then phone the office or on-call manager straight away. Use this form to record the concern as soon as it is safe to do so — it does not replace telling a manager.</p></div>
  </div>;
}

export default function Safeguarding() {
  const qc = useQueryClient();
  const { data, isLoading, isError, refetch } = useGetSafeguarding({ query: { queryKey: getGetSafeguardingQueryKey(), staleTime: 15_000, refetchOnWindowFocus: true } });
  const refresh = () => void qc.invalidateQueries({ queryKey: getGetSafeguardingQueryKey() });
  const [reporting, setReporting] = useState(false);
  const [receipt, setReceipt] = useState<{ id: number; reference: string } | null>(null);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("open");

  const incidents = data?.incidents ?? [];
  const selected = incidents.find((i) => i.id === selectedId) ?? null;
  const filtered = useMemo(() => incidents.filter((i) => {
    if (statusFilter === "open" ? i.status === "closed" : statusFilter !== "all" && i.status !== statusFilter) return false;
    const q = search.trim().toLowerCase();
    return !q || [i.reference, i.peopleInvolved, i.description, i.location, i.reporterName].some((v) => v.toLowerCase().includes(q));
  }), [incidents, search, statusFilter]);
  const counts = useMemo(() => ({
    open: incidents.filter((i) => i.status !== "closed").length,
    newReports: incidents.filter((i) => i.status === "reported").length,
    high: incidents.filter((i) => i.status !== "closed" && i.riskLevel === "high").length,
  }), [incidents]);

  if (isLoading) return <div className="p-8 text-muted-foreground">Loading safeguarding…</div>;
  if (isError || !data) return <div className="p-8 space-y-2"><p className="text-destructive">Safeguarding records could not be loaded.</p><Button variant="outline" onClick={() => void refetch()}>Try again</Button></div>;
  const manager = data.canManage;
  const justReported = receipt ? data.ownReports.find((r) => r.id === receipt.id) : undefined;

  return <div className="mx-auto max-w-6xl space-y-6 p-4 sm:p-8">
    <header className="flex flex-wrap items-start justify-between gap-4">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-bold"><ShieldAlert className="w-6 h-6 text-primary" />Safeguarding</h1>
        <p className="text-muted-foreground">{manager
          ? "Confidential incidents, referrals and documents. Visible to managers only and never included in AI reviews."
          : "Raise a safeguarding concern. Only managers can read what you report."}</p>
      </div>
      {manager && <Button onClick={() => { setReceipt(null); setReporting(true); }} data-testid="button-sg-new"><Plus className="w-4 h-4 mr-1" />Record incident</Button>}
    </header>

    <UrgentNotice />

    {receipt && <div className="space-y-3 rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900" role="status" data-testid="text-sg-receipt">
      <p className="flex items-center gap-2 font-semibold"><CheckCircle2 className="w-4 h-4" />Concern recorded — reference {receipt.reference}</p>
      <p>A manager has been given access to your report. You can attach photos or documents now, before a manager starts reviewing it.</p>
      {justReported?.canAttach && <SafeguardingFiles incidentId={receipt.id} canUpload manager={false} onChanged={refresh} />}
    </div>}

    {!manager && <section className="rounded-lg border bg-card p-4 sm:p-6 space-y-4">
      <h2 className="font-semibold">Report a concern</h2>
      <ReportConcernForm onReported={(r) => { setReceipt(r); refresh(); }} />
    </section>}

    {!manager && data.ownReports.length > 0 && <section className="space-y-2">
      <h2 className="font-semibold">Concerns you have raised</h2>
      <p className="text-sm text-muted-foreground">For confidentiality, details are shown to managers only. Speak to your manager if you have more information.</p>
      <ul className="divide-y rounded-lg border bg-card">
        {data.ownReports.map((r) => <li key={r.id} className="space-y-2 p-3 text-sm" data-testid={`row-sg-own-${r.id}`}>
          <div className="flex flex-wrap items-center gap-3"><span className="font-medium">{r.reference}</span>
            <span className="text-muted-foreground">Raised {fmt(r.createdAt, true)}</span>
            <span className="flex items-center gap-1 text-muted-foreground"><FileText className="w-3.5 h-3.5" />{r.documentCount} document{r.documentCount === 1 ? "" : "s"} attached by you</span></div>
          {r.canAttach && r.id !== receipt?.id && <SafeguardingFiles incidentId={r.id} canUpload manager={false} onChanged={refresh} />}
        </li>)}
      </ul>
    </section>}

    {manager && <>
      <div className="grid gap-3 sm:grid-cols-3">
        {[{ k: "Open incidents", v: counts.open }, { k: "New reports to review", v: counts.newReports }, { k: "Open high-risk", v: counts.high }].map((c) =>
          <div key={c.k} className="rounded-lg border bg-card p-4"><p className="text-sm text-muted-foreground">{c.k}</p><p className="text-2xl font-semibold">{c.v}</p></div>)}
      </div>
      <div className="flex flex-wrap gap-3">
        <div className="relative min-w-[220px] flex-1"><Search className="absolute left-3 top-2.5 w-4 h-4 text-muted-foreground" />
          <Input className="pl-9" placeholder="Search reference, people or details…" value={search} onChange={(e) => setSearch(e.target.value)} data-testid="input-sg-search" /></div>
        <select aria-label="Filter by status" className="h-9 rounded-md border border-input bg-background px-3 text-sm" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} data-testid="select-sg-filter">
          <option value="open">All open</option>
          {STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABELS[s].label}</option>)}
          <option value="all">All records</option>
        </select>
      </div>
      {filtered.length === 0
        ? <p className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">{incidents.length ? "No incidents match these filters." : "No safeguarding incidents have been recorded."}</p>
        : <ul className="space-y-2">{filtered.map((i: SafeguardingIncident) => <li key={i.id}>
          <button type="button" onClick={() => setSelectedId(i.id)} className="w-full rounded-lg border bg-card p-4 text-left hover:bg-muted/40" data-testid={`card-sg-${i.id}`}>
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-semibold">{i.reference}</span><StatusPill status={i.status} />
              {i.riskLevel === "high" && <span className="rounded-full border border-rose-300 bg-rose-100 px-2.5 py-0.5 text-xs font-medium text-rose-800">High risk</span>}
              <span className="ml-auto text-sm text-muted-foreground">{fmt(i.occurredOn)}</span>
            </div>
            <p className="mt-1 text-sm font-medium">{label(CONCERN_LABELS, i.concernType)} · {i.peopleInvolved.split("\n")[0].slice(0, 120)}</p>
            <p className="mt-1 line-clamp-2 text-sm text-muted-foreground">{i.description}</p>
            <p className="mt-2 text-xs text-muted-foreground">Raised by {i.reporterName} · Risk: {label(RISK_LABELS, i.riskLevel)} · {i.documents.length} document{i.documents.length === 1 ? "" : "s"}</p>
          </button>
        </li>)}</ul>}
    </>}

    <Dialog open={reporting} onOpenChange={setReporting}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader><DialogTitle>Record a safeguarding incident</DialogTitle>
          <DialogDescription>After saving, open the record to assess risk, record referrals and attach documents.</DialogDescription></DialogHeader>
        <ReportConcernForm onCancel={() => setReporting(false)} onReported={(r) => { setReporting(false); refresh(); setSelectedId(r.id); }} />
      </DialogContent>
    </Dialog>

    <Sheet open={!!selected} onOpenChange={(o) => { if (!o) setSelectedId(null); }}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-2xl">
        {selected && <>
          <SheetHeader className="mb-4"><SheetTitle className="flex items-center gap-2">{selected.reference}<StatusPill status={selected.status} /></SheetTitle>
            <SheetDescription>{label(CONCERN_LABELS, selected.concernType)}</SheetDescription></SheetHeader>
          <IncidentDetail key={selected.id} incident={selected} onChanged={refresh} />
        </>}
      </SheetContent>
    </Sheet>
  </div>;
}
