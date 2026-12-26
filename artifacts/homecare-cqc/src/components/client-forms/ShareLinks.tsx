import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  useListClientFormLinks, useCreateClientFormLink, useRevokeClientFormLink, getListClientFormLinksQueryKey,
  type ClientFormLink, type ClientFormSummary,
} from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import { Copy, Link2 } from "lucide-react";
import { errorMessage } from "@/components/staff-portal/shared";

const STATE_LABEL: Record<ClientFormLink["state"], string> = {
  active: "Waiting", submitted: "All sent back", expired: "Expired", cancelled: "Cancelled",
};
const fmt = (s: string) => new Date(s).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" });
export const sharedFormUrl = (token: string) => `${window.location.origin}${import.meta.env.BASE_URL}client-form/${token}`;

/**
 * Manager panel to send one private fill-in-and-sign link covering the ticked
 * forms, and to follow up or cancel earlier links for this client.
 */
export function ShareLinks({ clientId, forms, initialKeys = [], onlyForForm }: {
  clientId: number; forms: ClientFormSummary[]; initialKeys?: string[]; onlyForForm?: string;
}) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const key = getListClientFormLinksQueryKey(clientId);
  const { data: allLinks, isError, refetch } = useListClientFormLinks(clientId, { query: { queryKey: key } });
  const links = onlyForForm ? allLinks?.filter((l) => l.forms.some((f) => f.key === onlyForForm)) : allLinks;
  const create = useCreateClientFormLink();
  const revoke = useRevokeClientFormLink();
  const [selected, setSelected] = useState<string[]>(initialKeys);
  const [recipient, setRecipient] = useState("");
  const [days, setDays] = useState(14);
  const [newUrl, setNewUrl] = useState("");
  const [error, setError] = useState("");

  const toggle = (k: string, on: boolean) => setSelected((p) => on ? [...p, k] : p.filter((x) => x !== k));
  const ordered = forms.filter((f) => selected.includes(f.key)).map((f) => f.key);

  async function copy(url: string) {
    try { await navigator.clipboard.writeText(url); toast({ title: "Link copied" }); }
    catch { toast({ title: "Copy the link manually", description: "Your browser blocked automatic copying.", variant: "destructive" }); }
  }
  async function onCreate() {
    setError("");
    try {
      const made = await create.mutateAsync({ id: clientId, data: { recipientName: recipient.trim(), expiresInDays: days, formKeys: ordered } });
      const url = sharedFormUrl(made.token);
      setNewUrl(url);
      void qc.invalidateQueries({ queryKey: key });
      void copy(url);
    } catch (e) { setError(errorMessage(e, "The link could not be created.")); }
  }
  async function onRevoke(id: number) {
    if (!window.confirm("Cancel this link? Anyone who has it will no longer be able to open these forms.")) return;
    try { await revoke.mutateAsync({ id: clientId, linkId: id }); void qc.invalidateQueries({ queryKey: key }); }
    catch (e) { toast({ title: "Link not cancelled", description: errorMessage(e, "Try again."), variant: "destructive" }); }
  }

  return <div className="space-y-4" data-testid="panel-cf-share">
    <p className="text-sm text-muted-foreground">The person you send the link to can open each ticked form with its current answers, fill it in, type their signature and send it back. Each form comes back to you as a draft to check and mark complete. Anyone with the link can open it, so send it only to that person.</p>
    <fieldset className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <legend className="text-sm font-medium">Forms to include ({ordered.length} selected)</legend>
        {forms.length > 1 && <button type="button" className="text-xs underline" onClick={() => setSelected(ordered.length ? [] : forms.map((f) => f.key))}>{ordered.length ? "Clear all" : "Select all"}</button>}
      </div>
      <div className="grid max-h-64 gap-1 overflow-y-auto rounded-md border p-2 sm:grid-cols-2">
        {forms.map((f) => <label key={f.key} className="flex cursor-pointer items-start gap-2 rounded p-1.5 text-sm hover:bg-muted/40">
          <Checkbox checked={selected.includes(f.key)} onCheckedChange={(v) => toggle(f.key, v === true)} data-testid={`check-cf-share-${f.key}`} className="mt-0.5" />
          <span><span className="text-xs text-muted-foreground">{f.code}</span> {f.title}</span>
        </label>)}
      </div>
    </fieldset>
    <div className="grid gap-3 sm:grid-cols-[1fr_auto_auto] sm:items-end">
      <div className="space-y-1.5"><Label htmlFor="cf-share-recipient">Who is it for?</Label>
        <Input id="cf-share-recipient" value={recipient} maxLength={200} placeholder="Example: the client or their daughter" onChange={(e) => setRecipient(e.target.value)} data-testid="input-cf-share-recipient" /></div>
      <div className="space-y-1.5"><Label htmlFor="cf-share-days">Expires after</Label>
        <select id="cf-share-days" className="flex h-9 rounded-md border border-input bg-background px-3 text-sm" value={days} onChange={(e) => setDays(Number(e.target.value))}>
          {[3, 7, 14, 30].map((d) => <option key={d} value={d}>{d} days</option>)}</select></div>
      <Button disabled={!recipient.trim() || !ordered.length || create.isPending} onClick={() => void onCreate()} data-testid="button-cf-share-create">{create.isPending ? "Creating…" : "Create link"}</Button>
    </div>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    {newUrl && <div className="space-y-1 rounded border border-primary/30 bg-background p-2">
      <p className="text-xs text-muted-foreground">New link: copy it now. For security it won't be shown again.</p>
      <div className="flex gap-2"><Input readOnly value={newUrl} onFocus={(e) => e.currentTarget.select()} data-testid="text-cf-share-url" />
        <Button variant="outline" size="sm" onClick={() => void copy(newUrl)}><Copy className="w-4 h-4 mr-1" />Copy</Button></div>
    </div>}

    {isError && <p className="text-sm text-destructive">Links could not be loaded. <button className="underline" onClick={() => void refetch()}>Try again</button></p>}
    {links && links.length > 0 && <div className="space-y-2">
      <p className="flex items-center gap-2 text-sm font-medium"><Link2 className="w-4 h-4 text-primary" />{onlyForForm ? "Links that include this form" : "Links sent for this client"}</p>
      <ul className="divide-y rounded border bg-background text-sm">
        {links.map((l) => {
          const back = l.forms.filter((f) => f.submittedAt).length;
          return <li key={l.id} className="space-y-1 p-2">
            <div className="flex flex-wrap items-center gap-2">
              <p className="min-w-0 flex-1"><span className="font-medium">{l.recipientName}</span> · <span className="text-muted-foreground">{STATE_LABEL[l.state]} · {back} of {l.forms.length} sent back</span></p>
              {l.state === "active" && <Button size="sm" variant="ghost" className="text-destructive" onClick={() => void onRevoke(l.id)} data-testid={`button-cf-share-revoke-${l.id}`}>Cancel link</Button>}
            </div>
            <p className="text-xs text-muted-foreground">Created {fmt(l.createdAt)} by {l.createdByName}
              {l.state === "active" && ` · Expires ${fmt(l.expiresAt)}`}
              {l.lastOpenedAt && ` · Last opened ${fmt(l.lastOpenedAt)}`}</p>
            <ul className="flex flex-wrap gap-1">
              {l.forms.map((f) => <li key={f.key} className={`rounded px-1.5 py-0.5 text-xs ${f.submittedAt ? "bg-emerald-50 text-emerald-800" : "bg-muted text-muted-foreground"}`}
                title={f.submittedAt ? `Sent back ${fmt(f.submittedAt)} by ${f.submittedByName}` : "Not sent back yet"}>{f.code}{f.submittedAt ? " ✓" : ""}</li>)}
            </ul>
          </li>;
        })}
      </ul>
    </div>}
  </div>;
}
