import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useParams } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import {
  useGetClientProfile,
  useUpdateClientProfile,
  useDeleteClientProfile,
  useRestoreClientProfileRevision,
  getGetClientProfileQueryKey,
  getListClientProfileRevisionsQueryKey,
  getListClientProfilesQueryKey,
} from "@workspace/api-client-react";
import type { Client, ClientSectionsInput, ClientUpdate } from "@workspace/api-client-react";
import {
  ArrowLeft, AlertTriangle, Save, Undo2, RotateCw, Trash2, Archive, ArchiveRestore, FileText, ShieldAlert, CheckCircle2, NotebookPen,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Skeleton } from "@/components/ui/skeleton";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import { ClientSourceDocuments } from "@/components/ClientSourceDocuments";
import { ClientDocumentDraft } from "@/components/ClientDocumentDraft";
import { ClientProfileSharing } from "@/components/ClientProfileSharing";
import { ClientCrossCheck } from "@/components/ClientCrossCheck";
import { ClientProfileHistory } from "@/components/ClientProfileHistory";
import {
  SECTION_DEFS, SECTION_MAX, STATUS_META, type SectionKey, formatDateOnly, ageFrom, formatTimestamp, initials, errorStatus, errorMessage,
} from "@/lib/client-profile";
import { checkDuplicateClient, type DuplicateClientMatch } from "@/lib/duplicate-client-check";

type Status = Client["status"];
interface Draft {
  name: string;
  preferredName: string;
  dateOfBirth: string;
  status: Status;
  reviewNotes: string;
  sections: Record<SectionKey, string>;
}

function toDraft(c: Client): Draft {
  return {
    name: c.name,
    preferredName: c.preferredName ?? "",
    dateOfBirth: c.dateOfBirth ?? "",
    status: c.status,
    reviewNotes: c.reviewNotes ?? "",
    sections: { ...c.sections },
  };
}

function diff(base: Draft, d: Draft): Omit<ClientUpdate, "version"> {
  const out: Omit<ClientUpdate, "version"> = {};
  if (d.name.trim() !== base.name) out.name = d.name.trim();
  if (d.preferredName !== base.preferredName) out.preferredName = d.preferredName.trim() || null;
  if (d.dateOfBirth !== base.dateOfBirth) out.dateOfBirth = d.dateOfBirth || null;
  if (d.status !== base.status) out.status = d.status;
  if (d.reviewNotes !== base.reviewNotes) out.reviewNotes = d.reviewNotes;
  const sections: ClientSectionsInput = {};
  let any = false;
  for (const { key } of SECTION_DEFS) {
    if (d.sections[key] !== base.sections[key]) { sections[key] = d.sections[key]; any = true; }
  }
  if (any) out.sections = sections;
  return out;
}

const LEAVE_MSG = "You have unsaved changes to this client profile. Leave and discard them?";

export default function ClientProfile() {
  const params = useParams<{ id: string }>();
  const id = params.id ?? "";
  const [, setLocation] = useLocation();
  const qc = useQueryClient();
  const { toast } = useToast();
  const query = useGetClientProfile(id, { query: { enabled: !!id, queryKey: getGetClientProfileQueryKey(id), refetchOnWindowFocus: false } });
  const update = useUpdateClientProfile();
  const del = useDeleteClientProfile();
  const restore = useRestoreClientProfileRevision();

  const [base, setBase] = useState<Draft | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [savedClient, setSavedClient] = useState<Client | null>(null);
  const [version, setVersion] = useState(0);
  const [conflict, setConflict] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [pendingDupeSave, setPendingDupeSave] = useState<{ extra?: Partial<Draft>; matches: DuplicateClientMatch[] } | null>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [documentDraftApplying, setDocumentDraftApplying] = useState(false);
  const [draftFocus, setDraftFocus] = useState<SectionKey>();
  const initializedFor = useRef<string | null>(null);

  const client = query.data;

  // Hydrate once per client id (never on refetch) so in-progress edits are never overwritten.
  useEffect(() => {
    if (client && client.id === id && initializedFor.current !== id) {
      initializedFor.current = id;
      const d = toDraft(client);
      setBase(d); setDraft(d); setSavedClient(client); setVersion(client.version); setConflict(false); setSaveError("");
    }
  }, [client, id]);

  const changes = useMemo(() => (base && draft ? diff(base, draft) : {}), [base, draft]);
  const dirty = Object.keys(changes).length > 0;
  const saving = update.isPending;
  const busy = saving || del.isPending || restore.isPending || documentDraftApplying;
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;

  // Guard: browser unload, in-app link clicks, and back/forward.
  useEffect(() => {
    if (!dirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ""; };
    const onClick = (e: MouseEvent) => {
      const a = (e.target as HTMLElement | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!a || a.target === "_blank" || (a.hasAttribute("download") && a.href.startsWith("blob:")) || e.defaultPrevented) return;
      if (!window.confirm(LEAVE_MSG)) { e.preventDefault(); e.stopPropagation(); }
      else dirtyRef.current = false;
    };
    // Sentinel history entry so Back lands on the same URL and we can ask first.
    const url = window.location.href;
    window.history.pushState({ clientGuard: true }, "", url);
    const onPop = () => {
      if (!dirtyRef.current) return;
      if (window.confirm(LEAVE_MSG)) { dirtyRef.current = false; window.history.back(); }
      else window.history.pushState({ clientGuard: true }, "", url);
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    document.addEventListener("click", onClick, true);
    window.addEventListener("popstate", onPop);
    return () => {
      window.removeEventListener("beforeunload", onBeforeUnload);
      document.removeEventListener("click", onClick, true);
      window.removeEventListener("popstate", onPop);
    };
  }, [dirty]);

  function set<K extends keyof Draft>(k: K, v: Draft[K]) { if (!busy) setDraft((d) => (d ? { ...d, [k]: v } : d)); }
  function setSection(k: SectionKey, v: string) { if (!busy) setDraft((d) => (d ? { ...d, sections: { ...d.sections, [k]: v } } : d)); }

  function applyServer(c: Client) {
    qc.setQueryData(getGetClientProfileQueryKey(c.id), c);
    qc.invalidateQueries({ queryKey: getListClientProfilesQueryKey() });
    const d = toDraft(c);
    setSavedClient(c); setBase(d); setDraft(d); setVersion(c.version);
  }

  function performSave(extra?: Partial<Draft>) {
    if (!base || !draft || busy || conflict) return;
    const target = extra ? { ...draft, ...extra } : draft;
    if (!target.name.trim()) { setSaveError("Name cannot be empty."); return; }
    const tooLong = SECTION_DEFS.find((s) => target.sections[s.key].length > SECTION_MAX);
    if (tooLong || target.reviewNotes.length > SECTION_MAX) { setSaveError(`${tooLong?.label ?? "Review notes"} exceeds ${SECTION_MAX.toLocaleString()} characters.`); return; }
    const body = diff(base, target);
    if (Object.keys(body).length === 0) return;
    setSaveError("");
    setPendingDupeSave(null);
    if (extra) setDraft(target);
    update.mutate(
      { id, data: { version, ...body } },
      {
        onSuccess: (c) => {
          setConflict(false);
          applyServer(c);
          qc.invalidateQueries({ queryKey: getListClientProfileRevisionsQueryKey(id) });
          toast({ title: c.status === "reviewed" && base.status !== "reviewed" ? "Manager review saved" : "Profile saved", description: `Version ${c.version}` });
        },
        onError: (e) => {
          if (errorStatus(e) === 409) setConflict(true);
          else setSaveError(errorMessage(e, "Save failed. Your edits are still here — try again."));
        },
      }
    );
  }

  async function save(extra?: Partial<Draft>) {
    if (!base || !draft || busy || conflict) return;
    const target = extra ? { ...draft, ...extra } : draft;
    const identityChanged =
      target.name.trim() !== base.name.trim() ||
      (target.preferredName ?? "").trim() !== (base.preferredName ?? "").trim() ||
      (target.dateOfBirth ?? "") !== (base.dateOfBirth ?? "");
    if (identityChanged && target.name.trim()) {
      const matches = await checkDuplicateClient({
        name: target.name.trim(),
        preferredName: target.preferredName?.trim() || null,
        dateOfBirth: target.dateOfBirth || null,
        excludeProfileId: id,
      });
      if (matches.length > 0) {
        setPendingDupeSave({ extra, matches });
        return;
      }
    }
    performSave(extra);
  }

  async function reloadLatest() {
    if (busy) return;
    if (dirty && !window.confirm("Reloading replaces your unsaved edits with the latest saved version. Copy anything you need first. Continue?")) return;
    const res = await query.refetch();
    if (res.isSuccess && res.data) { applyServer(res.data); setConflict(false); setSaveError(""); }
    else setSaveError("Could not reload the latest version. Your unsaved edits have been kept. Try again.");
  }

  function discard() {
    if (!busy && base && window.confirm("Discard all unsaved changes?")) { setDraft(base); setSaveError(""); }
  }

  if (!id) return <NotFoundState />;
  if (query.isLoading || (client && !draft)) return <LoadingState />;
  if (query.isError && (!client || [401, 403, 404].includes(errorStatus(query.error) ?? 0))) {
    if (errorStatus(query.error) === 404) return <NotFoundState />;
    return (
      <Shell>
        <div className="rounded-xl border bg-card p-10 text-center">
          <AlertTriangle className="mx-auto h-8 w-8 text-destructive" />
          <p className="mt-3 font-medium">Could not load this profile</p>
          <p className="mt-1 text-sm text-muted-foreground">{errorMessage(query.error)}</p>
          <Button variant="outline" className="mt-4" onClick={() => query.refetch()} data-testid="button-retry-client"><RotateCw className="mr-2 h-4 w-4" />Try again</Button>
        </div>
      </Shell>
    );
  }
  if (!client || !draft || !base) return <NotFoundState />;

  const meta = STATUS_META[base.status];
  const age = ageFrom(base.dateOfBirth);
  const isArchived = base.status === "archived";

  return (
    <Shell>
      {/* Header */}
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div className="flex items-start gap-4">
          <div className={cn("flex h-14 w-14 shrink-0 items-center justify-center rounded-full text-lg font-semibold",
            isArchived ? "bg-muted text-muted-foreground" : "bg-primary/10 text-primary")}>{initials(base.name)}</div>
          <div className="min-w-0">
            <h1 className="text-2xl font-bold tracking-tight text-foreground" data-testid="text-client-name">{base.name}</h1>
            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
              {base.preferredName && <span>Known as <span className="font-medium text-foreground">{base.preferredName}</span></span>}
              <span data-testid="text-client-dob">DOB {formatDateOnly(base.dateOfBirth)}{age !== null ? ` (${age})` : ""}</span>
              <span className={cn("rounded-full border px-2.5 py-0.5 text-xs font-medium", meta.cls)} data-testid="status-client">{meta.label}</span>
            </div>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {isArchived ? (
            <Button variant="outline" size="sm" disabled={busy || dirty} onClick={() => save({ status: "draft" })} data-testid="button-restore-client"
              title={dirty ? "Save or discard your edits first" : undefined}>
              <ArchiveRestore className="mr-2 h-4 w-4" /> Restore as draft
            </Button>
          ) : (
            <Button variant="outline" size="sm" disabled={busy || dirty} onClick={() => save({ status: "archived" })} data-testid="button-archive-client"
              title={dirty ? "Save or discard your edits first" : undefined}>
              <Archive className="mr-2 h-4 w-4" /> Archive
            </Button>
          )}
          <Button variant="outline" size="sm" className="text-destructive hover:text-destructive" disabled={busy} onClick={() => setDeleteOpen(true)} data-testid="button-delete-client">
            <Trash2 className="mr-2 h-4 w-4" /> Delete
          </Button>
        </div>
      </div>

      {pendingDupeSave && (
        <div role="alert" className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950 space-y-2">
          <p className="font-semibold">Possible duplicate client detected</p>
          <p className="text-xs">The updated name or date of birth matches existing records. Nothing will be merged automatically.</p>
          <ul className="list-disc pl-5 text-xs space-y-1">
            {pendingDupeSave.matches.map((m) => (
              <li key={`${m.kind}:${m.id}`}>
                <span className="font-medium">{m.name}</span> ({m.kind === "client_profile" ? "Client Profile" : "Care Plan"}
                {m.reference ? ` · Ref ${m.reference}` : ""}) — {m.reason}
              </li>
            ))}
          </ul>
          <div className="flex gap-2 pt-1">
            <Button type="button" variant="outline" size="sm" onClick={() => setPendingDupeSave(null)}>Cancel</Button>
            <Button type="button" size="sm" onClick={() => performSave(pendingDupeSave.extra)} disabled={busy}>Save anyway</Button>
          </div>
        </div>
      )}

      {base.status === "draft" && (
        <div className="flex items-start gap-3 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900" role="note" data-testid="status-unverified-warning">
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
          <div className="min-w-0 space-y-3">
            <p><span className="font-semibold">Manager review not yet saved.</span> If you have checked this profile against current records, you can mark it reviewed below. No approval from another manager is required. Until that review is saved, do not rely on this draft for care delivery, medication or risk decisions.</p>
            <Button
              type="button"
              size="sm"
              disabled={busy || conflict}
              data-testid="button-mark-client-reviewed"
              onClick={() => {
                if (window.confirm("I have checked this profile against current records and confirm my manager review. This will save any unsaved profile edits and mark the profile Reviewed by manager. It does not authorise medication or treatment changes. Continue?")) {
                  save({ status: "reviewed" });
                }
              }}
            >
              <CheckCircle2 className="mr-2 h-4 w-4" />
              {saving ? "Saving review…" : "Mark reviewed"}
            </Button>
            <p className="text-xs">Records your manager check only, not clinical authorisation. Any unsaved profile edits are saved with the review.</p>
          </div>
        </div>
      )}
      {base.status === "reviewed" && (
        <div className="flex items-start gap-3 rounded-lg border border-primary/20 bg-primary/5 px-4 py-3 text-sm text-foreground">
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
          <p>Marked reviewed by a manager. This is an administrative review record, not clinical authorisation; always follow current prescriptions and professional guidance.</p>
        </div>
      )}

      {conflict && (
        <div className="rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm" role="alert" data-testid="status-conflict">
          <div className="flex items-start gap-3">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
            <div className="space-y-2">
              <p className="font-semibold text-destructive">Not saved — this profile was changed elsewhere.</p>
              <p className="text-foreground">Your edits are still on this page and have not been lost. Copy any text you need, then choose <span className="font-medium">Reload latest</span> to load the current version and re-apply your changes.</p>
               <Button size="sm" variant="outline" onClick={reloadLatest} disabled={query.isFetching || busy} data-testid="button-reload-latest">
                <RotateCw className={cn("mr-2 h-4 w-4", query.isFetching && "animate-spin")} /> Reload latest
              </Button>
            </div>
          </div>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
         <fieldset disabled={busy} className="min-w-0 space-y-6">
          {/* Details */}
          <section className="rounded-xl border bg-card p-4 shadow-sm sm:p-6">
            <h2 className="text-sm font-semibold uppercase tracking-wider text-muted-foreground">Profile details</h2>
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="c-name">Full name</Label>
                <Input id="c-name" value={draft.name} maxLength={200} onChange={(e) => set("name", e.target.value)} data-testid="input-client-name" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="c-pref">Preferred name</Label>
                <Input id="c-pref" value={draft.preferredName} maxLength={200} onChange={(e) => set("preferredName", e.target.value)} data-testid="input-client-preferred" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="c-dob">Date of birth</Label>
                <Input id="c-dob" type="date" value={draft.dateOfBirth} onChange={(e) => set("dateOfBirth", e.target.value)} data-testid="input-client-dob" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="c-status">Review status</Label>
                 <Select value={draft.status} onValueChange={(v) => set("status", v as Status)} disabled={busy}>
                  <SelectTrigger id="c-status" data-testid="select-client-status"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="draft">Draft — unverified</SelectItem>
                    <SelectItem value="reviewed">Reviewed by manager</SelectItem>
                    <SelectItem value="archived">Archived</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
          </section>

          {/* Sections */}
          <nav aria-label="Profile sections" className="flex gap-1.5 overflow-x-auto pb-1">
            {SECTION_DEFS.map((s) => (
              <a key={s.key} href={`#sec-${s.key}`} onClick={(e) => { e.preventDefault(); e.stopPropagation(); document.getElementById(`sec-${s.key}`)?.scrollIntoView({ behavior: "smooth", block: "start" }); }}
                className={cn("shrink-0 rounded-full border px-3 py-1 text-xs font-medium transition-colors hover:border-primary/40 hover:text-primary",
                  draft.sections[s.key] !== base.sections[s.key] ? "border-amber-300 bg-amber-50 text-amber-900" : "bg-card text-muted-foreground")}>
                {s.label}
              </a>
            ))}
          </nav>

          {SECTION_DEFS.map((s) => {
            const val = draft.sections[s.key];
            const changed = val !== base.sections[s.key];
            const over = val.length > SECTION_MAX;
            return (
              <section key={s.key} id={`sec-${s.key}`} className={cn("scroll-mt-4 rounded-xl border bg-card p-4 shadow-sm transition-colors sm:p-6", changed && "border-amber-300")}>
                <div className="flex items-baseline justify-between gap-3">
                  <Label htmlFor={`ta-${s.key}`} className="text-base font-semibold text-foreground">{s.label}</Label>
                  {changed && <span className="text-xs font-medium text-amber-700">Unsaved</span>}
                </div>
                <p className="mt-0.5 text-xs text-muted-foreground">{s.hint}</p>
                <Button type="button" variant="link" size="sm" className="mt-1 h-auto px-0"
                  data-testid={`button-document-suggestions-${s.key}`} aria-controls="client-document-draft"
                  onClick={() => {
                    setDraftFocus(s.key);
                    const panel = document.getElementById("client-document-draft");
                    panel?.focus({ preventScroll: true });
                    panel?.scrollIntoView({ behavior: "smooth", block: "start" });
                  }}>
                  Generate / review {s.label} from documents
                </Button>
                <p className="text-xs text-muted-foreground">Private suggestions need your consent and review. Existing text and unsaved edits are kept.</p>
                <Textarea
                  id={`ta-${s.key}`}
                  value={val}
                  onChange={(e) => setSection(s.key, e.target.value)}
                  placeholder="Nothing recorded yet."
                  className="mt-3 min-h-[120px] resize-y text-sm leading-relaxed"
                  aria-invalid={over}
                  data-testid={`input-section-${s.key}`}
                />
                <p className={cn("mt-1 text-right text-xs tabular-nums", over ? "text-destructive" : "text-muted-foreground")}>
                  {val.length.toLocaleString()} / {SECTION_MAX.toLocaleString()}
                </p>
              </section>
            );
          })}
        </fieldset>

        {/* Right rail: always visible review notes + save */}
        <aside className="space-y-4 lg:sticky lg:top-0 lg:self-start">
           {savedClient && <ClientProfileSharing id={id} version={version} status={base.status} disabled={busy || dirty || conflict} />}
            {savedClient && <ClientDocumentDraft id={id} profileVersion={version} focusedSection={draftFocus} disabled={busy || dirty || conflict} onApplyingChange={setDocumentDraftApplying} onApplied={(updated) => {
              applyServer(updated);
              setConflict(false); setSaveError("");
              toast({ title: "Document suggestions approved", description: `Profile version ${updated.version}. Review the changed sections and original sources before relying on them.` });
            }} />}
            {savedClient && <ClientCrossCheck id={id} status={base.status} profileVersion={version} disabled={busy || dirty || conflict} />}
           <fieldset disabled={busy}><ClientSourceDocuments key={id} clientId={id} /></fieldset>
          <div className="rounded-xl border bg-card p-4 shadow-sm">
            <div className="flex items-center gap-2">
              <NotebookPen className="h-4 w-4 text-primary" />
              <Label htmlFor="c-notes" className="font-semibold">Manager review notes</Label>
            </div>
            <p className="mt-1 text-xs text-muted-foreground">Gaps, checks outstanding, what was verified and against which record.</p>
             <Textarea id="c-notes" value={draft.reviewNotes} disabled={busy} onChange={(e) => set("reviewNotes", e.target.value)}
              placeholder="No review notes yet." className={cn("mt-3 min-h-[140px] text-sm", draft.reviewNotes !== base.reviewNotes && "border-amber-300")}
              data-testid="input-review-notes" />
          </div>

          <div className={cn("rounded-xl border p-4 shadow-sm transition-colors", dirty ? "border-amber-300 bg-amber-50/60" : "bg-card")}>
            <p className="text-sm font-medium" data-testid="status-save">
              {saving ? "Saving…" : documentDraftApplying ? "Applying document suggestions…" : dirty ? `${Object.keys(changes).length} unsaved change group${Object.keys(changes).length === 1 ? "" : "s"}` : "All changes saved"}
            </p>
            {saveError && <p className="mt-1 text-xs text-destructive" role="alert">{saveError}</p>}
            <div className="mt-3 flex gap-2">
               <Button className="flex-1" onClick={() => save()} disabled={!dirty || busy || conflict} data-testid="button-save-client">
                <Save className="mr-2 h-4 w-4" /> {saving ? "Saving…" : "Save"}
              </Button>
               <Button variant="outline" onClick={discard} disabled={!dirty || busy} aria-label="Discard changes" data-testid="button-discard-client">
                <Undo2 className="h-4 w-4" />
              </Button>
            </div>
            {conflict && <p className="mt-2 text-xs text-muted-foreground">Saving is paused until you reload the latest version.</p>}
          </div>

          {savedClient && <ClientProfileHistory
            key={id}
            clientId={id}
            current={savedClient}
            dirty={dirty}
            blocked={busy || deleteOpen || conflict}
            restoring={restore.isPending}
            onRestore={(revisionVersion, done) => {
              if (dirty || busy || deleteOpen || conflict) return;
              restore.mutate({ id, revisionVersion, data: { version } }, {
                onSuccess: (c) => {
                  applyServer(c);
                  setConflict(false);
                  setSaveError("");
                  qc.invalidateQueries({ queryKey: getListClientProfileRevisionsQueryKey(id) });
                  toast({ title: "Earlier version restored as draft", description: `Version ${c.version} now requires manager review.` });
                  done();
                },
                onError: (e) => {
                  if (errorStatus(e) === 409) {
                    setConflict(true);
                    done("This profile changed elsewhere. Your draft has been kept. Reload latest before restoring.");
                  } else done(errorMessage(e, "Restore failed. No changes were made."));
                },
              });
            }}
          />}

          <div className="rounded-xl border bg-card p-4 text-xs text-muted-foreground shadow-sm">
            <p className="mb-2 text-sm font-semibold text-foreground">Record</p>
            <dl className="space-y-1.5">
              <div className="flex justify-between gap-2"><dt>Version</dt><dd className="tabular-nums text-foreground">{version}</dd></div>
              <div className="flex justify-between gap-2"><dt>Created</dt><dd className="text-right text-foreground">{formatTimestamp(client.createdAt)}</dd></div>
              <div className="flex justify-between gap-2"><dt>Last updated</dt><dd className="text-right text-foreground">{formatTimestamp(client.updatedAt)}</dd></div>
            </dl>
            <div className="mt-3 border-t pt-3">
              <p className="flex items-center gap-1.5 font-medium text-foreground"><FileText className="h-3.5 w-3.5" /> Source</p>
              {client.sourceFilename ? (
                <p className="mt-1 break-all" data-testid="text-source-filename">
                  Imported from <span className="text-foreground">{client.sourceFilename}</span>. Historical content — may be out of date; verify before relying on it.
                </p>
              ) : (
                <p className="mt-1">Entered manually — no imported source.</p>
              )}
            </div>
          </div>
        </aside>
      </div>

      <DeleteDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        name={base.name}
        pending={del.isPending}
        onConfirm={(done) => {
          del.mutate({ id, params: { version } }, {
            onSuccess: () => {
              dirtyRef.current = false;
              qc.removeQueries({ queryKey: getGetClientProfileQueryKey(id) });
              qc.invalidateQueries({ queryKey: getListClientProfilesQueryKey() });
              toast({ title: "Client deleted" });
              setDeleteOpen(false);
              initializedFor.current = null;
               setBase(null); setDraft(null); setSavedClient(null);
              setLocation("/client-profiles");
            },
            onError: (e) => {
              done(errorStatus(e) === 409
                ? "This profile changed since you opened it. Close this dialog, reload the latest version, and try again."
                : errorMessage(e, "Delete failed."));
            },
          });
        }}
      />
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="space-y-6">
      <Link href="/client-profiles" className="inline-flex items-center gap-1.5 text-sm font-medium text-muted-foreground transition-colors hover:text-primary" data-testid="link-back-clients">
        <ArrowLeft className="h-4 w-4" /> All clients
      </Link>
      {children}
    </div>
  );
}

function LoadingState() {
  return (
    <Shell>
      <div className="flex items-center gap-4">
        <Skeleton className="h-14 w-14 rounded-full" />
        <div className="space-y-2"><Skeleton className="h-6 w-56" /><Skeleton className="h-4 w-72" /></div>
      </div>
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="space-y-4">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-40 w-full rounded-xl" />)}</div>
        <Skeleton className="h-64 w-full rounded-xl" />
      </div>
    </Shell>
  );
}

function NotFoundState() {
  return (
    <Shell>
      <div className="rounded-xl border bg-card p-10 text-center" data-testid="status-client-not-found">
        <p className="font-semibold">Client not found</p>
        <p className="mt-1 text-sm text-muted-foreground">This profile may have been deleted, or the link is incorrect.</p>
      </div>
    </Shell>
  );
}

function DeleteDialog({ open, onOpenChange, name, pending, onConfirm }: {
  open: boolean; onOpenChange: (o: boolean) => void; name: string; pending: boolean; onConfirm: (done: (err: string) => void) => void;
}) {
  const [typed, setTyped] = useState("");
  const [err, setErr] = useState("");
  useEffect(() => { if (!open) { setTyped(""); setErr(""); } }, [open]);
  const match = typed.trim() === name.trim();
  return (
    <AlertDialog open={open} onOpenChange={(o) => { if (!pending) onOpenChange(o); }}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Permanently delete this client?</AlertDialogTitle>
          <AlertDialogDescription>
            This removes the entire profile, all eight sections, review notes and original source documents for <span className="font-semibold text-foreground">{name}</span>. It cannot be undone. If you only want to hide it, archive instead.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <div className="space-y-1.5">
          <Label htmlFor="del-confirm">Type the client's full name to confirm</Label>
          <Input id="del-confirm" value={typed} onChange={(e) => setTyped(e.target.value)} disabled={pending} autoComplete="off" data-testid="input-delete-confirm" />
          {err && <p className="text-sm text-destructive" role="alert">{err}</p>}
        </div>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>Cancel</AlertDialogCancel>
          <Button variant="destructive" disabled={!match || pending} onClick={() => { setErr(""); onConfirm(setErr); }} data-testid="button-confirm-delete">
            {pending ? "Deleting…" : "Delete permanently"}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
