// KLO93: Inspection-Day Evidence Binder (read-only, live).
import { useEffect, useState } from "react";
import { Link } from "wouter";
import { useAuth } from "@workspace/replit-auth-web";
import { api } from "@/lib/klo93";
import { BookOpen, Printer } from "lucide-react";

type Kloe = { id: number; code: string; question: string; rating: string | null; evidenceCount: number; evidence: { id: number; title: string; evidenceType: string }[] };
type Domain = { id: number; name: string; rating: string | null; kloeCount: number; evidenceCount: number; openActions: number; kloes: Kloe[] };
type Data = {
  generatedAt: string; domains: Domain[];
  monthlyAudits: { total: number; signedOff: number; openAuditActions: number };
  incidents: { total: number; open: number; monitoring: number; closed: number; reg18Pending: number; reg18Yes: number; reg18No: number };
  staffCompliance: Record<string, number>;
};
const TABS = ["Safe", "Effective", "Caring", "Responsive", "Well-Led", "Section 19"] as const;

export default function EvidenceBinder() {
  const { user } = useAuth();
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState("");
  const [tab, setTab] = useState<(typeof TABS)[number]>("Safe");
  useEffect(() => { api<Data>("/evidence-binder").then(setData).catch((e) => setError(e.message)); }, []);
  if (user?.role !== "admin") return <div className="p-6">Manager access required.</div>;

  const domain = data?.domains.find((d) => d.name.toLowerCase().replace(/[^a-z]/g, "").startsWith(tab.toLowerCase().replace(/[^a-z]/g, "")));
  const generated = data ? new Date(data.generatedAt).toLocaleString("en-GB", { timeZone: "Europe/London" }) : "";

  return (
    <div className="p-4 md:p-6 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2"><BookOpen className="w-6 h-6 text-primary" /> Inspection-Day Evidence Binder</h1>
          <p className="text-sm text-muted-foreground">Live evidence organised by CQC Key Question{generated ? ` · generated ${generated}` : ""}.</p>
        </div>
        <button onClick={() => window.print()} className="inline-flex items-center gap-2 rounded-md border px-3 py-2 text-sm font-medium hover:bg-muted print:hidden"><Printer className="w-4 h-4" /> Print / export summary</button>
      </div>
      {error && <div className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</div>}
      <div className="flex flex-wrap gap-2 print:hidden">
        {TABS.map((t) => (
          <button key={t} onClick={() => setTab(t)} className={`rounded-full border px-3 py-1 text-sm ${tab === t ? "bg-primary text-primary-foreground border-primary" : "bg-white"}`}>
            {t === "Section 19" ? "Section 19 Registration (Tan Yard Farm Move)" : t}
          </button>
        ))}
      </div>

      {tab !== "Section 19" && (
        <div className="space-y-3">
          {data && !domain && <p className="text-sm text-muted-foreground">No “{tab}” Key Question found in the portal.</p>}
          {domain && (
            <>
              <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                <Stat label="Recorded rating" value={domain.rating ?? "Not rated"} />
                <Stat label="Quality statements" value={domain.kloeCount} />
                <Stat label="Evidence items" value={domain.evidenceCount} />
                <Stat label="Open actions" value={domain.openActions} />
              </div>
              {tab === "Safe" && data && (
                <div className="grid gap-3 md:grid-cols-3">
                  <Card title="Incidents & Health Concerns"><Link href="/incidents" className="text-primary underline">{data.incidents.total} records</Link> · {data.incidents.open} open · {data.incidents.monitoring} monitoring · {data.incidents.reg18Pending} Regulation 18 checks pending</Card>
                  <Card title="Staff compliance"><Link href="/expiry-radar" className="text-primary underline">Expiry Radar</Link>: {data.staffCompliance.expired ?? 0} expired · {data.staffCompliance.d30 ?? 0} within 30 days · {data.staffCompliance.missing ?? 0} missing date</Card>
                  <Card title="Monthly audits"><Link href="/monthly-audits" className="text-primary underline">{data.monthlyAudits.signedOff} of {data.monthlyAudits.total} signed off</Link> · {data.monthlyAudits.openAuditActions} open audit actions</Card>
                </div>
              )}
              {domain.kloes.map((k) => (
                <div key={k.id} className="rounded-lg border bg-white p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="font-semibold"><Link href={`/kloes/${k.id}`} className="hover:underline">{k.code}: {k.question}</Link></div>
                    <span className="rounded-full bg-muted px-2 py-0.5 text-xs">{k.rating ?? "Not rated"} · {k.evidenceCount} evidence</span>
                  </div>
                  {k.evidence.length > 0 && <ul className="mt-2 list-disc pl-5 text-sm">{k.evidence.map((e) => <li key={e.id}>{e.title} <span className="text-muted-foreground">({e.evidenceType})</span></li>)}</ul>}
                </div>
              ))}
            </>
          )}
        </div>
      )}

      {tab === "Section 19" && (
        <div className="space-y-3">
          <div className="rounded-lg border bg-white p-4 text-sm space-y-2">
            <h2 className="text-lg font-semibold">Section 19 registration: office move to Tan Yard Farm (2027)</h2>
            <p>Evidence prepared for the CQC change of location / registration variation:</p>
            <ul className="list-disc pl-5">
              <li>CQC Address Change Application (Unique Homecare, 2027)</li>
              <li>Statement of Purpose (Tan Yard Farm, 2027)</li>
              <li>Office Move Transition Pack 2027</li>
            </ul>
            <p className="text-muted-foreground">These documents are held in the office paperwork. Upload the final signed copies to the <Link href="/documents" className="text-primary underline">Documents</Link> library so they can be shown here. Confirmation of the Tan Yard Farm notice is a Registered Manager decision.</p>
          </div>
          <div className="rounded-lg border bg-white p-4 text-sm">
            Related portal evidence: <Link href="/documents" className="text-primary underline">Documents</Link> · <Link href="/evidence" className="text-primary underline">Evidence Library</Link>
          </div>
        </div>
      )}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string | number }) {
  return <div className="rounded-lg border bg-white p-3"><div className="text-xl font-bold">{value}</div><div className="text-xs text-muted-foreground">{label}</div></div>;
}
function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return <div className="rounded-lg border bg-white p-3 text-sm"><div className="font-semibold">{title}</div><div className="mt-1">{children}</div></div>;
}
