import { createRoot } from "react-dom/client";
import { useCallback, useEffect, useState } from "react";
import { QueryClient, QueryClientProvider, useQuery, useQueryClient } from "@tanstack/react-query";
import { getListClientProfileRevisionsQueryKey, listClientProfileRevisions, type Client } from "@workspace/api-client-react";
import { Route } from "wouter";
import { ClientDocumentDraft } from "../src/components/ClientDocumentDraft";
import ClientProfile from "../src/pages/ClientProfile";

declare global {
  interface Window {
    __documentDraftApproval?: { initialProfile: Client };
  }
}

function DraftApprovalHarness({ initialProfile }: { initialProfile: Client }) {
  const queryClient = useQueryClient();
  const [profile, setProfile] = useState(initialProfile);
  const [appliedProfiles, setAppliedProfiles] = useState<Client[]>([]);
  const [applying, setApplying] = useState(false);
  const [revisionInvalidations, setRevisionInvalidations] = useState(0);
  useEffect(() => {
    const revisionKey = JSON.stringify(getListClientProfileRevisionsQueryKey(initialProfile.id));
    // Count invalidation events directly, including those that suppress refetch.
    return queryClient.getQueryCache().subscribe(event => {
      if (event.type === "updated" && event.action.type === "invalidate"
        && JSON.stringify(event.query.queryKey) === revisionKey) {
        setRevisionInvalidations(count => count + 1);
      }
    });
  }, [queryClient, initialProfile.id]);
  const onApplied = useCallback((next: Client) => {
    setAppliedProfiles(previous => [...previous, next]);
    setProfile(next);
  }, []);

  // Seed a fresh, active revision query. No mount, focus, reconnect or timer
  // refetch can satisfy the test: only production approval invalidation can.
  useQuery({
    queryKey: getListClientProfileRevisionsQueryKey(initialProfile.id),
    queryFn: () => listClientProfileRevisions(initialProfile.id),
    initialData: { items: [], nextBeforeVersion: null },
    staleTime: Infinity,
    refetchOnMount: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });

  return <>
    <pre data-testid="displayed-profile">{JSON.stringify(profile)}</pre>
    <pre data-testid="applied-profiles">{JSON.stringify(appliedProfiles)}</pre>
    <span data-testid="approval-pending">{String(applying)}</span>
    <span data-testid="revision-invalidations">{revisionInvalidations}</span>
    <ClientDocumentDraft
      id={profile.id}
      profileVersion={profile.version}
      disabled={false}
      onApplied={onApplied}
      onApplyingChange={setApplying}
    />
  </>;
}

// Loaded only by intercepted test HTML. Let Vite resolve all dependencies so
// this provider and the real component share the same React Query context.
createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    {window.location.pathname.startsWith("/client-profiles/") ? (
      <Route path="/client-profiles/:id" component={ClientProfile} />
    ) : window.__documentDraftApproval ? (
      <DraftApprovalHarness initialProfile={window.__documentDraftApproval.initialProfile} />
    ) : <ClientDocumentDraft
      id="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
      profileVersion={7}
      disabled={false}
      onApplied={() => { throw new Error("Unexpected application of a draft"); }}
      onApplyingChange={() => {}}
    />}
  </QueryClientProvider>,
);