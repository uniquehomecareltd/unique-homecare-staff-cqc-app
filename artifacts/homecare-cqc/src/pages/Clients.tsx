import { useMemo, useState } from "react";
import { Link, useLocation } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import { useListClientProfiles, useCreateClientProfile, getListClientProfilesQueryKey, getGetClientProfileQueryKey } from "@workspace/api-client-react";
import { checkDuplicateClient, type DuplicateClientMatch } from "@/lib/duplicate-client-check";
import type { ClientSummary } from "@workspace/api-client-react";
import { Search, Plus, AlertTriangle, ChevronRight, FileText, UserRound, RotateCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { STATUS_META, formatDateOnly, ageFrom, initials, errorMessage } from "@/lib/client-profile";

type Filter = "active" | "draft" | "reviewed" | "archived" | "all";

export default function Clients() {
  const { data, isLoading, isError, error, refetch, isFetching } = useListClientProfiles();
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<Filter>("active");
  const [createOpen, setCreateOpen] = useState(false);

  const counts = useMemo(() => {
    const list = data ?? [];
    return {
      active: list.filter((c) => c.status !== "archived").length,
      draft: list.filter((c) => c.status === "draft").length,
      reviewed: list.filter((c) => c.status === "reviewed").length,
      archived: list.filter((c) => c.status === "archived").length,
      all: list.length,
    };
  }, [data]);

  const rows = useMemo(() => {
    const term = q.trim().toLowerCase();
    return (data ?? [])
      .filter((c) => {
        if (filter === "active") return c.status !== "archived";
        if (filter === "all") return true;
        return c.status === filter;
      })
      .filter((c) => !term || c.name.toLowerCase().includes(term) || (c.preferredName ?? "").toLowerCase().includes(term))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [data, q, filter]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-primary">Manager only</p>
          <h1 className="text-2xl font-bold tracking-tight text-foreground sm:text-3xl">Clients</h1>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
            Person-centred care profiles. Imported content is historical and stays in draft until a manager has checked it against current records.
          </p>
        </div>
        <Button onClick={() => setCreateOpen(true)} data-testid="button-add-client" className="shrink-0">
          <Plus className="mr-2 h-4 w-4" /> Add client
        </Button>
      </div>

      {counts.draft > 0 && (
        <div className="flex items-start gap-3 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900" data-testid="status-draft-warning">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <p>
            <span className="font-semibold">{counts.draft} {counts.draft === 1 ? "profile needs" : "profiles need"} review.</span>{" "}
            Draft profiles are unverified and must not be relied on for care delivery until reviewed.
          </p>
        </div>
      )}

      <div className="rounded-xl border bg-card shadow-sm">
        <div className="flex flex-col gap-3 border-b p-3 sm:flex-row sm:items-center sm:justify-between sm:p-4">
          <div className="relative w-full sm:max-w-xs">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              type="search"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search name or preferred name"
              className="pl-9"
              aria-label="Search clients"
              data-testid="input-search-clients"
            />
          </div>
          <div role="tablist" aria-label="Filter by status" className="flex flex-wrap gap-1 rounded-lg bg-muted p-1">
            {(["active", "draft", "reviewed", "archived", "all"] as Filter[]).map((f) => (
              <button
                key={f}
                role="tab"
                aria-selected={filter === f}
                onClick={() => setFilter(f)}
                data-testid={`tab-filter-${f}`}
                className={cn(
                  "rounded-md px-3 py-1.5 text-xs font-medium capitalize transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  filter === f ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
                )}
              >
                {f} <span className="ml-1 tabular-nums text-muted-foreground">{counts[f]}</span>
              </button>
            ))}
          </div>
        </div>

        {isLoading ? (
          <div className="divide-y">
            {[0, 1, 2].map((i) => (
              <div key={i} className="flex items-center gap-4 p-4">
                <Skeleton className="h-10 w-10 rounded-full" />
                <div className="flex-1 space-y-2">
                  <Skeleton className="h-4 w-40" />
                  <Skeleton className="h-3 w-64" />
                </div>
              </div>
            ))}
          </div>
        ) : isError ? (
          <div className="flex flex-col items-center gap-3 p-10 text-center">
            <AlertTriangle className="h-8 w-8 text-destructive" />
            <p className="font-medium">Could not load clients</p>
            <p className="max-w-md text-sm text-muted-foreground">{errorMessage(error)}</p>
            <Button variant="outline" onClick={() => refetch()} disabled={isFetching} data-testid="button-retry-clients">
              <RotateCw className="mr-2 h-4 w-4" /> Try again
            </Button>
          </div>
        ) : (data ?? []).length === 0 ? (
          <div className="flex flex-col items-center gap-3 px-6 py-14 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-full bg-primary/10 text-primary">
              <UserRound className="h-6 w-6" />
            </div>
            <p className="font-semibold">No client profiles yet</p>
            <p className="max-w-md text-sm text-muted-foreground">
              Start with one person. Add a blank profile and fill in each section, or ask for their care documents to be imported in chat — imported profiles arrive as drafts for your review.
            </p>
            <Button onClick={() => setCreateOpen(true)} data-testid="button-add-first-client">
              <Plus className="mr-2 h-4 w-4" /> Add first client
            </Button>
          </div>
        ) : rows.length === 0 ? (
          <div className="p-10 text-center text-sm text-muted-foreground">No clients match this search or filter.</div>
        ) : (
          <ul className="divide-y">
            {rows.map((c) => <ClientRow key={c.id} c={c} />)}
          </ul>
        )}
      </div>

      <CreateClientDialog open={createOpen} onOpenChange={setCreateOpen} />
    </div>
  );
}

function ClientRow({ c }: { c: ClientSummary }) {
  const meta = STATUS_META[c.status];
  const age = ageFrom(c.dateOfBirth);
  return (
    <li>
      <Link
        href={`/client-profiles/${c.id}`}
        data-testid={`row-client-${c.id}`}
        className="group flex items-center gap-4 px-4 py-3.5 transition-colors hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:outline-none"
      >
        <div className={cn("flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-sm font-semibold",
          c.status === "archived" ? "bg-muted text-muted-foreground" : "bg-primary/10 text-primary")}>
          {initials(c.name)}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="truncate font-medium text-foreground">{c.name}</span>
            {c.preferredName && <span className="text-sm text-muted-foreground">known as {c.preferredName}</span>}
          </div>
          <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
            <span>DOB {formatDateOnly(c.dateOfBirth)}{age !== null ? ` · ${age}` : ""}</span>
            {c.sourceFilename && (
              <span className="inline-flex items-center gap-1"><FileText className="h-3 w-3" /> {c.sourceFilename}</span>
            )}
          </div>
        </div>
        <span className={cn("hidden shrink-0 rounded-full border px-2.5 py-0.5 text-xs font-medium sm:inline-block", meta.cls)}>{meta.short}</span>
        <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
      </Link>
    </li>
  );
}

function CreateClientDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const [, setLocation] = useLocation();
  const qc = useQueryClient();
  const create = useCreateClientProfile();
  const [name, setName] = useState("");
  const [preferredName, setPreferredName] = useState("");
  const [dob, setDob] = useState("");
  const [err, setErr] = useState("");
  const [checkingDupes, setCheckingDupes] = useState(false);
  const [dupeMatches, setDupeMatches] = useState<DuplicateClientMatch[]>([]);

  function reset() { setName(""); setPreferredName(""); setDob(""); setErr(""); setDupeMatches([]); }

  function performCreate() {
    setErr("");
    setDupeMatches([]);
    create.mutate(
      { data: { name: name.trim(), preferredName: preferredName.trim() || null, dateOfBirth: dob || null, status: "draft" } },
      {
        onSuccess: (client) => {
          qc.setQueryData(getGetClientProfileQueryKey(client.id), client);
          qc.invalidateQueries({ queryKey: getListClientProfilesQueryKey() });
          reset();
          onOpenChange(false);
          setLocation(`/client-profiles/${client.id}`);
        },
        onError: (e) => setErr(errorMessage(e, "Could not create client.")),
      }
    );
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) { setErr("Name is required."); return; }
    setErr("");
    setCheckingDupes(true);
    try {
      const matches = await checkDuplicateClient({
        name: name.trim(),
        preferredName: preferredName.trim() || null,
        dateOfBirth: dob || null,
      });
      if (matches.length > 0) {
        setDupeMatches(matches);
        return;
      }
    } finally {
      setCheckingDupes(false);
    }
    performCreate();
  }

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!create.isPending) { if (!o) reset(); onOpenChange(o); } }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Add client</DialogTitle>
          <DialogDescription>Creates a blank draft profile. You can fill in the eight care sections next.</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-4">
          <fieldset disabled={create.isPending} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="new-name">Full name</Label>
              <Input id="new-name" value={name} maxLength={200} onChange={(e) => setName(e.target.value)} autoFocus data-testid="input-new-client-name" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="new-pref">Preferred name <span className="font-normal text-muted-foreground">(optional)</span></Label>
              <Input id="new-pref" value={preferredName} maxLength={200} onChange={(e) => setPreferredName(e.target.value)} data-testid="input-new-client-preferred" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="new-dob">Date of birth <span className="font-normal text-muted-foreground">(optional)</span></Label>
              <Input id="new-dob" type="date" value={dob} onChange={(e) => setDob(e.target.value)} data-testid="input-new-client-dob" />
            </div>
          </fieldset>
          {err && <p className="text-sm text-destructive" role="alert">{err}</p>}
          {dupeMatches.length > 0 && (
            <div role="alert" className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 space-y-2">
              <p className="font-semibold">Possible duplicate client detected</p>
              <p className="text-xs">The following existing records match this name or date of birth. Nothing will be merged automatically.</p>
              <ul className="list-disc pl-4 text-xs space-y-1">
                {dupeMatches.map((m) => (
                  <li key={`${m.kind}:${m.id}`}>
                    <span className="font-medium">{m.name}</span> ({m.kind === "client_profile" ? "Client Profile" : "Care Plan"}
                    {m.reference ? ` · Ref ${m.reference}` : ""}) — {m.reason}
                  </li>
                ))}
              </ul>
              <div className="flex justify-end gap-2 pt-1">
                <Button type="button" variant="outline" size="sm" onClick={() => setDupeMatches([])}>Cancel</Button>
                <Button type="button" size="sm" onClick={performCreate} disabled={create.isPending}>Save anyway</Button>
              </div>
            </div>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={create.isPending || checkingDupes}>Cancel</Button>
            <Button type="submit" disabled={create.isPending || checkingDupes} data-testid="button-create-client">
              {create.isPending ? "Creating…" : checkingDupes ? "Checking…" : "Create draft profile"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
