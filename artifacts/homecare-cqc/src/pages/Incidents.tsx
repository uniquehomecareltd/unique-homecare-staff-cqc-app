// KLO93: Incidents & Health Concerns Log with CQC Regulation 18 check.
import { useEffect, useMemo, useState } from "react";
import { useAuth } from "@workspace/replit-auth-web";
import { api, ukDate } from "@/lib/klo93";
import { Plus, ShieldAlert } from "lucide-react";

type Incident = {
  id: number; clientName: string; incidentDate: string; category: string; severity: string;
  summary: string; actionsTaken: string; cqcReg18Notifiable: "pending" | "yes" | "no";
  cqcReg18Rationale: string; cqcNotifiedDate: string | null; status: "Open" | "Monitoring" | "Closed";
  createdBy: string; createdAt: string; updatedAt: string;
};
const CATEGORIES = ["Fall", "Health Concern", "Hospital Admission", "Medication / MAR", "Safeguarding", "Other"];
const SEVERITIES = ["Monitoring", "Low", "Moderate", "High"];
const FILTERS = ["All", "Open", "Monitoring", "Reg 18 Check Needed", "Closed"] as const;

const emptyForm = { clientName: "", incidentDate: "", category: "Health Concern", severity: "Monitoring", summary: "", actionsTaken: "", status: "Open" };

export default function Incidents() {
  const { user } = useAuth();
  const [rows, setRows] = useState<Incident[]>([]);
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>("All");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({ ...emptyForm });
  const [saving, setSaving] = useState(false);

  const load = async () => {
    setLoading(true);
    try { const d = await api<{ incidents: Incident[] }>("/incidents"); setRows(d.incidents); setError(""); }
    catch (e) { setError((e as Error).message); }
    finally { setLoading(false); }
  };
  useEffect(() => { void load(); }, []);

  const visible = useMemo(() => rows.filter((r) => {
    if (filter === "All") return true;
    if (filter === "Reg 18 Check Needed") return r.cqcReg18Notifiable === "pending";
    return r.status === filter;
  }), [rows, filter]);

  const patch = async (id: number, data: Partial<Incident>) => {
    try {
      const updated = await api<Incident>(`/incidents/${id}`, { method: "PATCH", body: JSON.stringify(data) });
      setRows((rs) => rs.map((r) => (r.id === id ? updated : r)));
    } catch (e) { setError((e as Error).message); }
  };

  const submit = async () => {
    setSaving(true);
    try {
      await api<Incident>("/incidents", { method: "POST", body: JSON.stringify(form) });
      setShowForm(false); setForm({ ...emptyForm }); await load();
    } catch (e) { setError((e as Error).message); }
    finally { setSaving(false); }
  };

  if (user?.role !== "admin") return <div className="p-6">Manager access required.</div>;

  return (
    <div className="p-4 md:p-6 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2"><ShieldAlert className="w-6 h-6 text-primary" /> Incidents &amp; Health Concerns</h1>
          <p className="text-sm text-muted-foreground">Log falls, health concerns, hospital admissions and medication issues, and record the CQC Regulation 18 decision for each one.</p>
        </div>
        <button onClick={() => setShowForm(true)} className="inline-flex items-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground hover:opacity-90">
          <Plus className="w-4 h-4" /> Log Incident / Health Concern
        </button>
      </div>

      <div className="flex flex-wrap gap-2">
        {FILTERS.map((f) => (
          <button key={f} onClick={() => setFilter(f)}
            className={`rounded-full border px-3 py-1 text-sm ${filter === f ? "bg-primary text-primary-foreground border-primary" : "bg-white hover:bg-muted"}`}>
            {f}{f === "Reg 18 Check Needed" ? ` (${rows.filter((r) => r.cqcReg18Notifiable === "pending").length})` : ""}
          </button>
        ))}
      </div>

      {error && <div className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</div>}
      {loading ? <p className="text-sm text-muted-foreground">Loading…</p> : visible.length === 0 ? (
        <div className="rounded-lg border bg-white p-8 text-center text-sm text-muted-foreground">No records here yet. Use “Log Incident / Health Concern” to add the first one.</div>
      ) : (
        <div className="space-y-3">
          {visible.map((r) => <IncidentCard key={r.id} r={r} onPatch={patch} />)}
        </div>
      )}

      {showForm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true">
          <div className="w-full max-w-lg rounded-xl bg-white p-5 shadow-xl max-h-[90vh] overflow-y-auto">
            <h2 className="text-lg font-bold">Log Incident / Health Concern</h2>
            <div className="mt-3 grid gap-3">
              <label className="text-sm font-medium">Client name
                <input className="mt-1 w-full rounded-md border px-3 py-2" value={form.clientName} onChange={(e) => setForm({ ...form, clientName: e.target.value })} />
              </label>
              <label className="text-sm font-medium">Date
                <input type="date" className="mt-1 w-full rounded-md border px-3 py-2" value={form.incidentDate} onChange={(e) => setForm({ ...form, incidentDate: e.target.value })} />
              </label>
              <div className="grid grid-cols-2 gap-3">
                <label className="text-sm font-medium">Category
                  <select className="mt-1 w-full rounded-md border px-3 py-2" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>
                    {CATEGORIES.map((c) => <option key={c}>{c}</option>)}
                  </select>
                </label>
                <label className="text-sm font-medium">Severity
                  <select className="mt-1 w-full rounded-md border px-3 py-2" value={form.severity} onChange={(e) => setForm({ ...form, severity: e.target.value })}>
                    {SEVERITIES.map((c) => <option key={c}>{c}</option>)}
                  </select>
                </label>
              </div>
              <label className="text-sm font-medium">What happened
                <textarea rows={3} className="mt-1 w-full rounded-md border px-3 py-2" value={form.summary} onChange={(e) => setForm({ ...form, summary: e.target.value })} />
              </label>
              <label className="text-sm font-medium">Actions taken
                <textarea rows={3} className="mt-1 w-full rounded-md border px-3 py-2" value={form.actionsTaken} onChange={(e) => setForm({ ...form, actionsTaken: e.target.value })} />
              </label>
              <label className="text-sm font-medium">Status
                <select className="mt-1 w-full rounded-md border px-3 py-2" value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>
                  <option>Open</option><option>Monitoring</option><option>Closed</option>
                </select>
              </label>
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <button onClick={() => setShowForm(false)} className="rounded-md border px-4 py-2 text-sm">Cancel</button>
              <button disabled={saving || !form.clientName || !form.incidentDate} onClick={submit} className="rounded-md bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-50">{saving ? "Saving…" : "Save record"}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function IncidentCard({ r, onPatch }: { r: Incident; onPatch: (id: number, d: Partial<Incident>) => Promise<void> }) {
  const [rationale, setRationale] = useState(r.cqcReg18Rationale);
  const regTone = r.cqcReg18Notifiable === "yes" ? "bg-red-100 text-red-800" : r.cqcReg18Notifiable === "no" ? "bg-emerald-100 text-emerald-800" : "bg-amber-100 text-amber-800";
  return (
    <div className="rounded-lg border bg-white p-4 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="font-semibold">{r.clientName} <span className="font-normal text-muted-foreground">· {ukDate(r.incidentDate)}</span></div>
          <div className="text-xs text-muted-foreground">{r.category} · Severity: {r.severity}{r.createdBy ? ` · Logged by ${r.createdBy}` : ""}</div>
        </div>
        <select value={r.status} onChange={(e) => onPatch(r.id, { status: e.target.value as Incident["status"] })} className="rounded-md border px-2 py-1 text-sm">
          <option>Open</option><option>Monitoring</option><option>Closed</option>
        </select>
      </div>
      {r.summary && <p className="mt-2 whitespace-pre-wrap text-sm">{r.summary}</p>}
      {r.actionsTaken && <p className="mt-1 whitespace-pre-wrap text-sm"><b>Actions taken:</b> {r.actionsTaken}</p>}
      <div className="mt-3 rounded-md bg-slate-50 p-3">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="font-medium">CQC Regulation 18 notifiable?</span>
          <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${regTone}`}>{r.cqcReg18Notifiable === "pending" ? "Check needed" : r.cqcReg18Notifiable === "yes" ? "Yes" : "No"}</span>
          {(["pending", "yes", "no"] as const).map((v) => (
            <button key={v} onClick={() => onPatch(r.id, { cqcReg18Notifiable: v })}
              className={`rounded border px-2 py-0.5 text-xs ${r.cqcReg18Notifiable === v ? "border-primary bg-primary/10" : "bg-white"}`}>
              {v === "pending" ? "Pending" : v === "yes" ? "Yes" : "No"}
            </button>
          ))}
          {r.cqcNotifiedDate && <span className="text-xs text-muted-foreground">CQC notified {ukDate(r.cqcNotifiedDate)}</span>}
        </div>
        <div className="mt-2 flex flex-col gap-2 sm:flex-row">
          <input className="flex-1 rounded-md border px-2 py-1 text-sm" placeholder="Reason for the Regulation 18 decision" value={rationale} onChange={(e) => setRationale(e.target.value)} />
          <input type="date" className="rounded-md border px-2 py-1 text-sm" value={r.cqcNotifiedDate ?? ""} onChange={(e) => onPatch(r.id, { cqcNotifiedDate: e.target.value || null })} title="Date CQC notified (if applicable)" />
          <button disabled={rationale === r.cqcReg18Rationale} onClick={() => onPatch(r.id, { cqcReg18Rationale: rationale })} className="rounded-md border px-3 py-1 text-sm disabled:opacity-50">Save reason</button>
        </div>
        <p className="mt-1 text-xs text-muted-foreground">The Regulation 18 decision is recorded here by the Registered Manager. Nothing is sent to CQC from this page.</p>
      </div>
    </div>
  );
}
