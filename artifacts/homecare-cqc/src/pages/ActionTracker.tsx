// KLO93: Audit Action Close-Out & Paper MAR Tracker.
import { useEffect, useMemo, useState } from "react";
import { Link } from "wouter";
import { useAuth } from "@workspace/replit-auth-web";
import { api, ukDate, ukMonth } from "@/lib/klo93";
import { ListChecks } from "lucide-react";

type OpenAction = { id: number; auditId: number; title: string; owner: string; deadline: string; notes: string | null; clientName: string; month: string; auditSignedOff: boolean; overdue: boolean };
type Blocking = { id: number; clientName: string; month: string; status: string; openActions: number };
type PlanAction = { id: number; title: string; priority: string; status: string; assignee: string | null; dueDate: string | null; overdue: boolean };
type Mar = { id: number; clientName: string; month: string; paperMarReceived: boolean; reconciledWithEmar: boolean; discrepancies: string; checkedBy: string; checkedAt: string | null };
type Data = { today: string; openAuditActions: OpenAction[]; unsignedAuditsWithOpenActions: Blocking[]; unsignedAudits: number; actionPlan: PlanAction[]; paperMarChecks: Mar[] };

export default function ActionTracker() {
  const { user } = useAuth();
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState("");
  const [view, setView] = useState<"all" | "overdue">("all");
  const load = () => api<Data>("/action-tracker").then(setData).catch((e) => setError(e.message));
  useEffect(() => { void load(); }, []);

  const actions = useMemo(() => (data?.openAuditActions ?? []).filter((a) => view === "all" || a.overdue), [data, view]);
  const byOwner = useMemo(() => {
    const m = new Map<string, OpenAction[]>();
    for (const a of actions) m.set(a.owner || "Unassigned", [...(m.get(a.owner || "Unassigned") ?? []), a]);
    return Array.from(m.entries());
  }, [actions]);

  if (user?.role !== "admin") return <div className="p-6">Manager access required.</div>;

  return (
    <div className="p-4 md:p-6 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2"><ListChecks className="w-6 h-6 text-primary" /> Audit Action Close-Out &amp; Paper MAR Tracker</h1>
          <p className="text-sm text-muted-foreground">Open monthly audit actions and Paper MAR reconciliation checks. Sign-off stays in Monthly Audits.</p>
        </div>
        <Link href="/monthly-audits" className="rounded-md bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground">Go to Monthly Audits</Link>
      </div>
      {error && <div className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</div>}

      {data && (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Stat label="Open audit actions" value={data.openAuditActions.length} />
          <Stat label="Overdue audit actions" value={data.openAuditActions.filter((a) => a.overdue).length} />
          <Stat label="Unsigned audits" value={data.unsignedAudits} />
          <Stat label="Unsigned audits with open actions" value={data.unsignedAuditsWithOpenActions.length} />
        </div>
      )}

      {data && data.unsignedAuditsWithOpenActions.length > 0 && (
        <section className="rounded-lg border border-amber-200 bg-amber-50 p-4">
          <h2 className="font-semibold text-amber-900">Audits with open actions to close before sign-off</h2>
          <ul className="mt-2 grid gap-1 text-sm md:grid-cols-2">
            {data.unsignedAuditsWithOpenActions.map((a) => (
              <li key={a.id}><Link href="/monthly-audits" className="underline">{a.clientName} · {ukMonth(a.month)}</Link>: {a.openActions} open action{a.openActions === 1 ? "" : "s"}</li>
            ))}
          </ul>
        </section>
      )}

      <section className="space-y-2">
        <div className="flex items-center gap-2">
          <h2 className="text-lg font-semibold">Open monthly audit actions by owner</h2>
          <button onClick={() => setView(view === "all" ? "overdue" : "all")} className="rounded-full border px-3 py-0.5 text-xs">{view === "all" ? "Show overdue only" : "Show all"}</button>
        </div>
        {byOwner.map(([owner, list]) => (
          <div key={owner} className="rounded-lg border bg-white">
            <div className="border-b bg-muted px-3 py-2 text-sm font-semibold">{owner} ({list.length})</div>
            <ul className="divide-y text-sm">
              {list.map((a) => (
                <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                  <span>{a.title} <span className="text-muted-foreground">· {a.clientName} · {ukMonth(a.month)}</span></span>
                  <span className={a.overdue ? "font-semibold text-red-700" : "text-muted-foreground"}>Due {ukDate(a.deadline)}{a.overdue ? " · overdue" : ""}</span>
                </li>
              ))}
            </ul>
          </div>
        ))}
        {data && byOwner.length === 0 && <p className="text-sm text-muted-foreground">No open audit actions in this view.</p>}
      </section>

      {data && data.actionPlan.length > 0 && (
        <section className="space-y-2">
          <h2 className="text-lg font-semibold">Open Action Plan items</h2>
          <ul className="divide-y rounded-lg border bg-white text-sm">
            {["High", "Medium", "Low"].flatMap((p) => data.actionPlan.filter((a) => a.priority === p)).map((a) => (
              <li key={a.id} className="flex flex-wrap justify-between gap-2 px-3 py-2">
                <span><span className="mr-2 rounded bg-muted px-1.5 py-0.5 text-xs">{a.priority}</span>{a.title}{a.assignee ? <span className="text-muted-foreground"> · {a.assignee}</span> : null}</span>
                <span className={a.overdue ? "font-semibold text-red-700" : "text-muted-foreground"}>{a.status} · due {ukDate(a.dueDate)}</span>
              </li>
            ))}
          </ul>
          <Link href="/actions" className="text-sm text-primary underline">Open Action Plan</Link>
        </section>
      )}

      <PaperMar data={data} onSaved={load} onError={setError} />
    </div>
  );
}

function PaperMar({ data, onSaved, onError }: { data: Data | null; onSaved: () => Promise<void>; onError: (s: string) => void }) {
  const [clientName, setClientName] = useState("");
  const [month, setMonth] = useState(() => new Date().toISOString().slice(0, 7));
  const save = async (row: Partial<Mar> & { clientName: string; month: string }) => {
    try { await api("/paper-mar-checks", { method: "POST", body: JSON.stringify(row) }); await onSaved(); }
    catch (e) { onError((e as Error).message); }
  };
  return (
    <section className="space-y-2">
      <h2 className="text-lg font-semibold">Paper MAR vs eMAR reconciliation</h2>
      <div className="flex flex-wrap items-end gap-2 rounded-lg border bg-white p-3">
        <label className="text-sm">Client<input className="mt-1 block rounded-md border px-2 py-1" value={clientName} onChange={(e) => setClientName(e.target.value)} /></label>
        <label className="text-sm">Month<input type="month" className="mt-1 block rounded-md border px-2 py-1" value={month} onChange={(e) => setMonth(e.target.value)} /></label>
        <button disabled={!clientName || !month} onClick={async () => { await save({ clientName, month }); setClientName(""); }} className="rounded-md border px-3 py-1.5 text-sm disabled:opacity-50">Add to checklist</button>
      </div>
      <div className="overflow-x-auto rounded-lg border bg-white">
        <table className="w-full text-sm">
          <thead className="bg-muted text-left"><tr><th className="p-2">Client</th><th className="p-2">Month</th><th className="p-2">Paper MAR received</th><th className="p-2">Reconciled with eMAR</th><th className="p-2">Discrepancies</th><th className="p-2">Checked by</th></tr></thead>
          <tbody>
            {(data?.paperMarChecks ?? []).map((m) => (
              <tr key={m.id} className="border-t">
                <td className="p-2 font-medium">{m.clientName}</td>
                <td className="p-2">{ukMonth(m.month)}</td>
                <td className="p-2"><input type="checkbox" checked={m.paperMarReceived} onChange={(e) => save({ ...m, paperMarReceived: e.target.checked })} /></td>
                <td className="p-2"><input type="checkbox" checked={m.reconciledWithEmar} onChange={(e) => save({ ...m, reconciledWithEmar: e.target.checked })} /></td>
                <td className="p-2"><input className="w-full rounded border px-2 py-1" defaultValue={m.discrepancies} onBlur={(e) => { if (e.target.value !== m.discrepancies) save({ ...m, discrepancies: e.target.value }); }} /></td>
                <td className="p-2 text-muted-foreground">{m.checkedBy || "—"}</td>
              </tr>
            ))}
            {data && data.paperMarChecks.length === 0 && <tr><td colSpan={6} className="p-4 text-center text-muted-foreground">No Paper MAR checks added yet.</td></tr>}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return <div className="rounded-lg border bg-white p-3"><div className="text-xl font-bold">{value}</div><div className="text-xs text-muted-foreground">{label}</div></div>;
}
