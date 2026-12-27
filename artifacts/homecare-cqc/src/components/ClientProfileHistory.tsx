import { useState } from "react";
import {
  listClientProfileRevisions,
  getListClientProfileRevisionsQueryKey,
  useGetClientProfileRevision,
} from "@workspace/api-client-react";
import type { Client } from "@workspace/api-client-react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { History, RotateCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { SECTION_DEFS, STATUS_META, formatDateOnly, formatTimestamp, errorMessage } from "@/lib/client-profile";
import { cn } from "@/lib/utils";

interface Props {
  clientId: string;
  current: Client;
  dirty: boolean;
  blocked: boolean;
  restoring: boolean;
  onRestore: (revisionVersion: number, done: (error?: string) => void) => void;
}

function actionLabel(action: string) {
  switch (action) {
    case "baseline": return "Original record";
    case "create": return "Created";
    case "update": return "Updated";
    case "restore": return "Restored";
    default: return action;
  }
}

function display(value: string | null | undefined) {
  return value?.trim() ? value : "Not recorded";
}

export function ClientProfileHistory({ clientId, current, dirty, blocked, restoring, onRestore }: Props) {
  const [selected, setSelected] = useState<number | null>(null);
  const [against, setAgainst] = useState<number | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [restoreError, setRestoreError] = useState("");
  const history = useInfiniteQuery({
    queryKey: [...getListClientProfileRevisionsQueryKey(clientId), "infinite"],
    initialPageParam: undefined as number | undefined,
    queryFn: ({ pageParam, signal }) => listClientProfileRevisions(clientId, {
      limit: 25, beforeVersion: pageParam,
    }, { signal }),
    getNextPageParam: (page) => page.nextBeforeVersion ?? undefined,
  });
  // The second comparison defaults to the saved profile, never the unsaved form.
  const selectedDetail = useGetClientProfileRevision(clientId, selected ?? 0, { query: { enabled: selected !== null } });
  const againstDetail = useGetClientProfileRevision(clientId, against ?? 0, { query: { enabled: against !== null } });
  const entries = history.data?.pages.flatMap((page) => page.items) ?? [];
  const left = selectedDetail.data?.snapshot;
  const right = against === null ? current : againstDetail.data?.snapshot;
  const otherLabel = against === null ? `Saved current (v${current.version})` : `Version ${against}`;

  const fields = left && right ? [
    { label: "Full name", left: left.name, right: right.name },
    { label: "Preferred name", left: left.preferredName, right: right.preferredName },
    { label: "Date of birth", left: left.dateOfBirth ? formatDateOnly(left.dateOfBirth) : null, right: right.dateOfBirth ? formatDateOnly(right.dateOfBirth) : null },
    { label: "Review status", left: STATUS_META[left.status].label, right: STATUS_META[right.status].label },
    { label: "Source filename", left: left.sourceFilename, right: right.sourceFilename },
    { label: "Manager review notes", left: left.reviewNotes, right: right.reviewNotes },
    ...SECTION_DEFS.map(({ key, label }) => ({ label, left: left.sections[key], right: right.sections[key] })),
  ] : [];
  const changed = fields.filter((field) => field.left !== field.right).length;

  return (
    <section className="rounded-xl border bg-card p-4 shadow-sm" aria-label="Profile history" data-testid="client-profile-history">
      <h2 className="flex items-center gap-2 text-sm font-semibold"><History className="h-4 w-4 text-primary" /> Version history</h2>
      <p className="mt-1 text-xs text-muted-foreground">Compare earlier saved care information. Document files are not part of profile history.</p>
      {history.isLoading && <p className="mt-3 text-sm text-muted-foreground" role="status">Loading versions…</p>}
      {history.isError && !history.isFetchNextPageError && (
        <div className="mt-3 text-sm text-destructive" role="alert">
          <p>Could not load version history. {errorMessage(history.error)}</p>
          <Button variant="outline" size="sm" className="mt-2" onClick={() => history.refetch()}><RotateCw className="mr-1 h-3 w-3" /> Retry</Button>
        </div>
      )}
      {history.isSuccess && entries.length === 0 && <p className="mt-3 text-sm text-muted-foreground">No saved versions are available yet.</p>}
      {entries.length > 0 && (
        <>
          <div className="mt-3 max-h-60 space-y-1 overflow-y-auto" aria-label="Saved versions">
            {entries.map((item) => (
              <button
                key={item.version}
                type="button"
                disabled={restoring}
                aria-pressed={selected === item.version}
                onClick={() => { setSelected(item.version); setAgainst(null); setRestoreError(""); }}
                className={cn("w-full rounded-md border px-3 py-2 text-left text-xs transition-colors hover:border-primary/40",
                  selected === item.version ? "border-primary bg-primary/5" : "border-border")}
                data-testid={`button-profile-revision-${item.version}`}
              >
                <span className="flex items-center justify-between gap-2 font-semibold text-foreground">
                  <span>Version {item.version} · {actionLabel(item.action)}</span>
                  {item.version === current.version && <span className="text-primary">Current</span>}
                </span>
                <span className="mt-0.5 block text-muted-foreground">
                  {item.actorName || "Unknown actor"} · {formatTimestamp(item.createdAt)}
                  {item.restoredFromVersion !== null && item.restoredFromVersion !== undefined && ` · from v${item.restoredFromVersion}`}
                </span>
              </button>
            ))}
          </div>
          {history.isFetchNextPageError && (
            <p className="mt-2 text-sm text-destructive" role="alert">Could not load older versions. {errorMessage(history.error)}</p>
          )}
          {history.hasNextPage && (
            <Button variant="outline" size="sm" className="mt-3"
              disabled={history.isFetching || restoring}
              onClick={() => history.fetchNextPage()}
              data-testid="button-load-more-revisions">
              {history.isFetchingNextPage ? "Loading older versions…" : history.isFetchNextPageError ? "Retry loading older versions" : "Load more"}
            </Button>
          )}
          {selected !== null && (
            <div className="mt-4 border-t pt-4">
              <label htmlFor="revision-compare" className="text-xs font-medium">Compare version {selected} with</label>
              <select id="revision-compare" className="mt-1 w-full rounded-md border bg-background px-2 py-2 text-sm"
                disabled={restoring}
                value={against ?? "current"} onChange={(event) => setAgainst(event.target.value === "current" ? null : Number(event.target.value))}>
                <option value="current">Saved current (v{current.version})</option>
                {entries.filter((item) => item.version !== selected).map((item) => (
                  <option key={item.version} value={item.version}>Version {item.version}</option>
                ))}
              </select>
              {selectedDetail.isLoading || (against !== null && againstDetail.isLoading) ? (
                <p className="mt-3 text-sm text-muted-foreground" role="status">Loading comparison…</p>
              ) : selectedDetail.isError || (against !== null && againstDetail.isError) ? (
                <div className="mt-3 text-sm text-destructive" role="alert">
                  <p>Could not load the selected version. {errorMessage(selectedDetail.error ?? againstDetail.error)}</p>
                  <Button variant="outline" size="sm" className="mt-2" onClick={() => {
                    if (selectedDetail.isError) selectedDetail.refetch();
                    if (against !== null && againstDetail.isError) againstDetail.refetch();
                  }}>Retry comparison</Button>
                </div>
              ) : left && right ? (
                <>
                  <p className="mt-3 text-xs text-muted-foreground">{changed} changed field{changed === 1 ? "" : "s"} · v{selected} versus {otherLabel}</p>
                  <div className="mt-2 max-h-[480px] space-y-2 overflow-y-auto">
                    {fields.map((field) => {
                      const different = field.left !== field.right;
                      return (
                        <div key={field.label} className={cn("rounded-md border p-2 text-xs", different && "border-amber-300 bg-amber-50/50")}>
                          <p className="font-semibold text-foreground">{field.label} {different && <span className="text-amber-800">· Changed</span>}</p>
                          <div className="mt-1 grid gap-2 sm:grid-cols-2">
                            <div className="min-w-0"><p className="text-muted-foreground">Version {selected}</p><p className="whitespace-pre-wrap break-words">{display(field.left)}</p></div>
                            <div className="min-w-0"><p className="text-muted-foreground">{otherLabel}</p><p className="whitespace-pre-wrap break-words">{display(field.right)}</p></div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                  <Button className="mt-3 w-full" variant="outline" disabled={blocked || restoring || selected === current.version}
                    title={dirty ? "Save or discard unsaved edits before restoring" : blocked ? "Finish the current action or reload latest first" : undefined}
                    onClick={() => { setRestoreError(""); setConfirmOpen(true); }} data-testid="button-restore-revision">
                    Restore version {selected}
                  </Button>
                  {dirty && <p className="mt-1 text-xs text-amber-800">Save or discard unsaved edits before restoring.</p>}
                </>
              ) : null}
            </div>
          )}
        </>
      )}
      <AlertDialog open={confirmOpen} onOpenChange={(open) => { if (!restoring) setConfirmOpen(open); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Restore version {selected}?</AlertDialogTitle>
            <AlertDialogDescription>
              Historical care information may be out of date. Restoring makes it a new unverified draft that requires manager review before use.
              The currently saved version remains in history. Source document files are unaffected.
            </AlertDialogDescription>
          </AlertDialogHeader>
          {restoreError && <p className="text-sm text-destructive" role="alert">{restoreError}</p>}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={restoring}>Cancel</AlertDialogCancel>
            <Button disabled={blocked || restoring || selected === null || selected === current.version} onClick={() => {
              if (selected === null) return;
              setRestoreError("");
              onRestore(selected, (error) => {
                if (error) setRestoreError(error);
                else setConfirmOpen(false);
              });
            }} data-testid="button-confirm-restore-revision">
              {restoring ? "Restoring…" : "Restore as draft"}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}