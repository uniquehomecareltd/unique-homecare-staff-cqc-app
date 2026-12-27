import { Link } from "wouter";
import { useGetStaffHandover, getGetStaffHandoverQueryKey } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { HrStatus } from "@/components/hr/core";
import { ExternalLink } from "lucide-react";

const formatDate = (value: string) => new Date(`${value}T00:00:00`).toLocaleDateString("en-GB");

/**
 * Read-only list of responsibilities a staff member still holds. Archiving keeps
 * client assignments and personnel records, so managers review and change them
 * explicitly on the existing client and personnel screens.
 */
export function HandoverChecklist({ staffId, name }: { staffId: string; name: string }) {
  const { data, isLoading, isError, refetch, isFetching } = useGetStaffHandover(staffId, {
    query: { queryKey: getGetStaffHandoverQueryKey(staffId), staleTime: 0 },
  });

  if (isLoading) {
    return <div className="space-y-2" role="status" aria-label="Loading handover checklist">
      <Skeleton className="h-16 w-full" /><Skeleton className="h-16 w-full" />
    </div>;
  }
  if (isError || !data) {
    return <div role="alert" className="rounded-md border p-3 text-sm space-y-2">
      <p>Could not load the handover checklist. Nothing has been changed.</p>
      <Button size="sm" variant="outline" disabled={isFetching} onClick={() => void refetch()}>Try again</Button>
    </div>;
  }

  const { clients, paperwork } = data;
  const paperworkHref = paperwork.personId ? `/staff-portal/hr?person=${paperwork.personId}` : "/staff-portal/hr";
  const paperworkCount = paperwork.outstanding.length + paperwork.expired.length;

  return <div className="space-y-4 text-sm" data-testid="handover-checklist">
    <p className="text-muted-foreground">
      Review what {name} is still responsible for. Nothing here is reassigned or deleted automatically — open each screen to make changes yourself.
    </p>

    <section className="rounded-md border p-3 space-y-2" aria-labelledby="handover-clients">
      <h3 id="handover-clients" className="font-semibold">Assigned clients ({clients.length})</h3>
      {clients.length ? <ul className="divide-y max-h-40 overflow-y-auto" data-testid="handover-clients">
        {clients.map(c => <li key={c.id} className="flex items-center justify-between gap-2 py-1.5">
          <span className="min-w-0">
            <span className="block font-medium truncate">{c.name}</span>
            <span className="block text-xs text-muted-foreground">Ref {c.reference}{c.reviewDate ? ` · Review ${formatDate(c.reviewDate)}` : ""}</span>
          </span>
          <Link href={`/clients/${c.id}`} className="shrink-0 inline-flex items-center gap-1 text-primary underline text-xs" data-testid={`handover-client-link-${c.id}`}>
            Review assignment<ExternalLink className="w-3 h-3" />
          </Link>
        </li>)}
      </ul> : <p className="text-muted-foreground">No clients are assigned.</p>}
      {clients.length > 0 && <p className="text-xs text-muted-foreground">These assignments stay in place after archiving. Assign another carer on each client's page if their care needs to continue.</p>}
    </section>

    <section className="rounded-md border p-3 space-y-2" aria-labelledby="handover-paperwork">
      <h3 id="handover-paperwork" className="font-semibold">Paperwork not yet verified ({paperworkCount})</h3>
      {paperwork.personId === null ? <p className="text-muted-foreground">No personnel file has been opened for this account yet.</p>
        : paperworkCount ? <ul className="divide-y max-h-40 overflow-y-auto" data-testid="handover-paperwork">
          {[...paperwork.expired.map(i => ({ ...i, status: "expired" })), ...paperwork.outstanding].map(i => <li key={i.id} className="flex items-center justify-between gap-2 py-1.5">
            <span className="min-w-0 truncate">{i.title}{i.expiryDate ? <span className="text-xs text-muted-foreground"> · Expiry {formatDate(i.expiryDate)}</span> : null}</span>
            <HrStatus status={i.status} />
          </li>)}
        </ul> : <p className="text-muted-foreground">All current paperwork is verified or marked not applicable.</p>}
      <Link href={paperworkHref} className="inline-flex items-center gap-1 text-primary underline text-xs" data-testid="handover-paperwork-link">
        Open personnel file<ExternalLink className="w-3 h-3" />
      </Link>
    </section>
  </div>;
}
