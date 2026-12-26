import { useEffect, useState } from "react";
import { Link } from "wouter";
import { Button } from "@/components/ui/button";
import { clientRequest, type Client } from "@/pages/CareClients";

type Share = { careClientId: number | null; version: number };

async function shareRequest(id: string, init?: RequestInit): Promise<Share> {
  const response = await fetch(`/api/client-profiles/${encodeURIComponent(id)}/share`, {
    credentials: "include", cache: "no-store", ...init,
  });
  if (!response.ok) {
    const body = await response.json().catch(() => ({})) as { error?: string };
    throw new Error(body.error ?? `Sharing request failed (${response.status})`);
  }
  return response.json() as Promise<Share>;
}

export function ClientProfileSharing({ id, version, status, disabled }: {
  id: string; version: number; status: string; disabled: boolean;
}) {
  const [rows, setRows] = useState<Client[]>([]);
  const [share, setShare] = useState<Share | null>(null);
  const [selected, setSelected] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    setShare(null); setRows([]); setError(""); setSelected("");
    Promise.all([shareRequest(id), clientRequest<Client[]>("?includeArchived=true")]).then(([current, clients]) => {
      if (!active) return;
      setShare(current); setSelected(String(current.careClientId ?? "")); setRows(clients);
    }).catch((e: Error) => { if (active) setError(e.message); });
    return () => { active = false; };
  }, [id, version]);

  async function save() {
    if (!share || disabled || busy || share.version !== version) return;
    setBusy(true); setError("");
    try {
      await shareRequest(id, {
        method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ version: share.version, careClientId: selected ? Number(selected) : null }),
      });
      // Link updates advance the profile's version. Reload only after saving,
      // with no unsaved form edits, so all versioned editor state is fresh.
      window.location.reload();
    } catch (e) { setError((e as Error).message); setBusy(false); }
  }
  const linked = share?.careClientId ?? null;
  return <section className="rounded-xl border bg-card p-4 shadow-sm space-y-3" aria-label="Share with assigned carers">
    <h2 className="font-semibold">Share with assigned carers</h2>
    <p className="text-xs text-muted-foreground">Choose the matching care-plan client explicitly. Only staff assigned to that care client can see this profile’s current reviewed sections and malware-clean PDFs. Manager review notes, drafts and history stay private. Changing the status back to draft or unlinking revokes access.</p>
    {status !== "reviewed" && <p className="text-sm text-amber-800">Not visible to carers until this profile is marked reviewed and saved.</p>}
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    {!share && !error && <p className="text-xs">Loading sharing settings…</p>}
    {share && <>
      <label htmlFor="share-care-client" className="block text-sm font-medium">Care-plan client</label>
      <select id="share-care-client" className="w-full rounded border bg-background p-2 text-sm" value={selected}
        disabled={busy || disabled || !rows.length} onChange={(e) => setSelected(e.target.value)}>
        <option value="">Not shared</option>
        {rows.map((row) => <option key={row.id} value={row.id}>{row.name} · {row.reference}{row.archivedAt ? " (archived)" : ""}</option>)}
      </select>
      {!rows.length && <p className="text-xs">No care-plan client records yet. <Link href="/clients" className="underline text-primary">Create one in Client care plans</Link>, then return to link it.</p>}
      {linked && <Link href={`/clients/${linked}`} className="block text-xs text-primary underline">Manage assigned staff for this care-plan client</Link>}
      <Button type="button" size="sm" variant="outline"
        disabled={busy || disabled || share.version !== version || selected === String(linked ?? "") || (!!selected && !rows.length)}
        onClick={() => void save()}>{busy ? "Saving…" : "Save sharing"}</Button>
      {share.version !== version && <p role="alert" className="text-xs text-destructive">Profile version changed. Reload before editing sharing.</p>}
    </>}
  </section>;
}