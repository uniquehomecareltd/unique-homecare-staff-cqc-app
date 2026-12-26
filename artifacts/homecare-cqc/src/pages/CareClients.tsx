import { useEffect, useState } from "react";
import { Link, useLocation } from "wouter";
import { useAuth } from "@workspace/replit-auth-web";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { checkDuplicateClient, type DuplicateClientMatch } from "@/lib/duplicate-client-check";

export interface Client {
  id: number; reference: string; name: string;
  careNeeds: string; preferences: string; communicationConsent: string; mobility: string;
  personalCare: string; nutrition: string; medicationSupport: string; risksInstructions: string;
  reviewDate: string | null;
  detailsRevision?: string;
  archivedAt?: string | null;
  archivedBy?: string | null;
  archivedReason?: string | null;
}

export function formatUkDate(value: string | null | undefined): string {
  if (!value) return "";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  const dd = String(d.getDate()).padStart(2, "0");
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  return `${dd}/${mm}/${d.getFullYear()}`;
}
export interface Plan {
  id: number; fileName: string; fileSize: number; contentType: string;
  planDate: string | null; uploadedAt: string; latest: boolean;
  malwareStatus: "pending" | "clean" | "rejected" | "error";
  malwareMessage: string | null; malwareScannedAt: string | null;
  scanRetryAvailable: boolean;
  hasExtractedText?: boolean;
}
export interface ClientDetailData extends Client { plans: Plan[]; staffIds: string[] }

export async function clientRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`/api/clients${path}`, { credentials: "include", ...init });
  if (!response.ok) {
    const body = await response.json().catch(() => ({})) as { error?: string };
    throw new Error(body.error ?? `Request failed (${response.status})`);
  }
  return response.status === 204 ? undefined as T : await response.json() as T;
}

export default function CareClients() {
  const { user } = useAuth();
  const [, navigate] = useLocation();
  const manager = user?.role === "admin";
  const [rows, setRows] = useState<Client[]>([]);
  const [filter, setFilter] = useState<"active" | "archived" | "all">("active");
  const [reference, setReference] = useState("");
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [retryingStuck, setRetryingStuck] = useState(false);
  const [retryStatus, setRetryStatus] = useState("");
  const [dupeMatches, setDupeMatches] = useState<DuplicateClientMatch[]>([]);
  useEffect(() => {
    const query = manager ? "?includeArchived=true" : "";
    clientRequest<Client[]>(query).then(setRows).catch((e: Error) => setError(e.message));
  }, [manager]);

  const activeRows = rows.filter((c) => !c.archivedAt);
  const archivedRows = rows.filter((c) => Boolean(c.archivedAt));
  const visibleRows = !manager
    ? activeRows
    : filter === "active"
      ? activeRows
      : filter === "archived"
        ? archivedRows
        : rows;

  async function createConfirmed() {
    setBusy(true); setError(""); setDupeMatches([]);
    try {
      const created = await clientRequest<Client>("", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reference, name }),
      });
      navigate(`/clients/${created.id}`);
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }

  async function add(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setError("");
    try {
      const matches = await checkDuplicateClient({ name: name.trim() });
      if (matches.length > 0) {
        setDupeMatches(matches);
        return;
      }
      await createConfirmed();
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }

  return <div className="space-y-6">
    <div><h1 className="text-2xl font-bold">Client care plans</h1>
      <p className="text-sm text-muted-foreground">Private records. Staff can only view clients assigned to them.</p></div>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    {user?.role === "admin" && <form onSubmit={add} className="rounded-lg border bg-card p-5 space-y-3">
      <h2 className="font-semibold">Add client</h2>
      <div className="grid gap-3 sm:grid-cols-2">
        <div><Label htmlFor="client-ref">Client reference</Label><Input id="client-ref" maxLength={80} required value={reference} onChange={(e) => setReference(e.target.value)} /></div>
        <div><Label htmlFor="client-name">Client name</Label><Input id="client-name" maxLength={160} required value={name} onChange={(e) => setName(e.target.value)} /></div>
      </div>
      {dupeMatches.length > 0 && (
        <div role="alert" className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 space-y-2">
          <p className="font-semibold">Possible duplicate client detected</p>
          <ul className="list-disc pl-4 text-xs space-y-1">
            {dupeMatches.map((m) => (
              <li key={`${m.kind}:${m.id}`}>
                <span className="font-medium">{m.name}</span> ({m.kind === "client_profile" ? "Client Profile" : "Care Plan"}
                {m.reference ? ` · Ref ${m.reference}` : ""}) — {m.reason}
              </li>
            ))}
          </ul>
          <div className="flex gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setDupeMatches([])}>Cancel</Button>
            <Button type="button" size="sm" onClick={() => void createConfirmed()} disabled={busy}>Save anyway</Button>
          </div>
        </div>
      )}
      <Button disabled={busy}>Create client</Button>
    </form>}
    {manager && (
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2" role="tablist" aria-label="Filter care plan clients">
          <Button type="button" size="sm" variant={filter === "active" ? "default" : "outline"} onClick={() => setFilter("active")}>
            Active ({activeRows.length})
          </Button>
          <Button type="button" size="sm" variant={filter === "archived" ? "default" : "outline"} onClick={() => setFilter("archived")}>
            Archived ({archivedRows.length})
          </Button>
          <Button type="button" size="sm" variant={filter === "all" ? "default" : "outline"} onClick={() => setFilter("all")}>
            All ({rows.length})
          </Button>
        </div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={retryingStuck}
          onClick={() => {
            setRetryingStuck(true);
            setError("");
            setRetryStatus("");
            void clientRequest<{ queuedPlans: { id: number }[]; queuedSourceDocuments: { id: string }[]; message: string }>(
              "/plans/scan-stuck",
              { method: "POST" },
            )
              .then((res) => setRetryStatus(res.message))
              .catch((e: Error) => setError(e.message))
              .finally(() => setRetryingStuck(false));
          }}
        >
          {retryingStuck ? "Queuing checks…" : "Retry all stuck care plan checks"}
        </Button>
      </div>
    )}
    {retryStatus && <p role="status" className="text-sm text-primary">{retryStatus}</p>}
    <div className="rounded-lg border bg-card divide-y">
      {visibleRows.map((c) => <Link key={c.id} href={`/clients/${c.id}`} className="flex flex-wrap items-center justify-between gap-2 p-4 hover:bg-muted/50">
        <span className="flex flex-wrap items-center gap-2">
          <span className="font-medium">{c.name}</span>
          {c.archivedAt && (
            <span className="inline-flex items-center rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-900">
              Archived (leaver) · {formatUkDate(c.archivedAt)}
            </span>
          )}
        </span>
        <span className="text-muted-foreground">{c.reference}</span>
      </Link>)}
      {!visibleRows.length && <p className="p-5 text-sm text-muted-foreground">
        {manager && filter === "archived"
          ? "No archived clients."
          : "No clients available to you yet."}
      </p>}
    </div>
  </div>;
}