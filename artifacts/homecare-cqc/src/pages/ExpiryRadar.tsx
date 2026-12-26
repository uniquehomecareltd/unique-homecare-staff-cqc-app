// KLO93: Staff Compliance Expiry Radar (read-only).
import { useEffect, useMemo, useState } from "react";
import { Link } from "wouter";
import { useAuth } from "@workspace/replit-auth-web";
import { api, ukDate } from "@/lib/klo93";
import { Radar } from "lucide-react";

type Row = {
  itemId: number; personId: number; staffName: string; staffCode: string | null; group: string; groupLabel: string;
  categoryLabel: string; title: string; expiryDate: string | null; daysLeft: number | null; band: "expired" | "d30" | "d60" | "missing" | "ok";
};
type Data = { today: string; counts: Record<string, number>; rows: Row[] };

const BANDS = [
  { key: "expired", label: "Expired", cls: "border-red-300 bg-red-50 text-red-800", dot: "bg-red-500" },
  { key: "d30", label: "Expiring within 30 days", cls: "border-amber-300 bg-amber-50 text-amber-900", dot: "bg-amber-500" },
  { key: "d60", label: "Expiring within 60 days", cls: "border-yellow-300 bg-yellow-50 text-yellow-900", dot: "bg-yellow-400" },
  { key: "missing", label: "Missing date / document", cls: "border-slate-300 bg-slate-50 text-slate-700", dot: "bg-slate-400" },
  { key: "ok", label: "Up to date", cls: "border-emerald-300 bg-emerald-50 text-emerald-800", dot: "bg-emerald-500" },
] as const;
const ORDER: Record<string, number> = { expired: 0, d30: 1, d60: 2, missing: 3, ok: 4 };

export default function ExpiryRadar() {
  const { user } = useAuth();
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState("");
  const [band, setBand] = useState<string>("all");
  const [group, setGroup] = useState<string>("all");

  useEffect(() => { api<Data>("/staff/expiry-radar").then(setData).catch((e) => setError(e.message)); }, []);

  const rows = useMemo(() => (data?.rows ?? [])
    .filter((r) => (band === "all" || r.band === band) && (group === "all" || r.group === group))
    .sort((a, b) => ORDER[a.band] - ORDER[b.band] || (a.expiryDate ?? "9999").localeCompare(b.expiryDate ?? "9999") || a.staffName.localeCompare(b.staffName)), [data, band, group]);
  const groups = useMemo(() => Array.from(new Map((data?.rows ?? []).map((r) => [r.group, r.groupLabel])).entries()), [data]);

  if (user?.role !== "admin") return <div className="p-6">Manager access required.</div>;

  return (
    <div className="p-4 md:p-6 space-y-4">
      <div>
        <h1 className="text-2xl font-bold flex items-center gap-2"><Radar className="w-6 h-6 text-primary" /> Staff Compliance Expiry Radar</h1>
        <p className="text-sm text-muted-foreground">Live from Staff HR records{data ? ` · today ${ukDate(data.today)}` : ""}. Read-only: update dates in each staff member's HR record.</p>
      </div>
      {error && <div className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</div>}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        {BANDS.map((b) => (
          <button key={b.key} onClick={() => setBand(band === b.key ? "all" : b.key)} className={`rounded-lg border p-3 text-left ${b.cls} ${band === b.key ? "ring-2 ring-primary" : ""}`}>
            <div className="text-2xl font-bold">{data?.counts[b.key] ?? "–"}</div>
            <div className="text-xs font-medium">{b.label}</div>
          </button>
        ))}
      </div>
      <div className="flex flex-wrap gap-2">
        <button onClick={() => setGroup("all")} className={`rounded-full border px-3 py-1 text-sm ${group === "all" ? "bg-primary text-primary-foreground" : "bg-white"}`}>All types</button>
        {groups.map(([k, label]) => (
          <button key={k} onClick={() => setGroup(k)} className={`rounded-full border px-3 py-1 text-sm ${group === k ? "bg-primary text-primary-foreground" : "bg-white"}`}>{label}</button>
        ))}
      </div>
      <div className="overflow-x-auto rounded-lg border bg-white">
        <table className="w-full text-sm">
          <thead className="bg-muted text-left"><tr>
            <th className="p-2">Status</th><th className="p-2">Staff member</th><th className="p-2">Item</th><th className="p-2">Expiry date</th><th className="p-2">Days</th><th className="p-2">HR record</th>
          </tr></thead>
          <tbody>
            {rows.map((r) => {
              const b = BANDS.find((x) => x.key === r.band)!;
              return (
                <tr key={r.itemId} className="border-t">
                  <td className="p-2"><span className="inline-flex items-center gap-2"><span className={`h-3 w-3 rounded-full ${b.dot}`} />{b.label}</span></td>
                  <td className="p-2 font-medium">{r.staffName}{r.staffCode ? <span className="text-muted-foreground"> · {r.staffCode}</span> : null}</td>
                  <td className="p-2">{r.categoryLabel}{r.title && r.title !== r.categoryLabel ? <span className="text-muted-foreground"> · {r.title}</span> : null}</td>
                  <td className="p-2">{ukDate(r.expiryDate)}</td>
                  <td className="p-2">{r.daysLeft === null ? "—" : r.daysLeft < 0 ? `${-r.daysLeft} days ago` : r.daysLeft}</td>
                  <td className="p-2"><Link href={`/staff-portal/hr?person=${r.personId}`} className="text-primary underline">Open Staff HR</Link></td>
                </tr>
              );
            })}
            {data && rows.length === 0 && <tr><td colSpan={6} className="p-6 text-center text-muted-foreground">Nothing in this view.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
