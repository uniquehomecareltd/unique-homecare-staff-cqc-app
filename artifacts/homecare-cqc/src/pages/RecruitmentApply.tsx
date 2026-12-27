import { useMemo } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useGetApplicantWorkspace, useApplicantCommand, getGetApplicantWorkspaceQueryKey, type PersonnelWorkspace } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { HrProvider, useFragmentToken, Reg19Notice, type HrCommand } from "@/components/hr/core";
import { SelfView } from "@/components/hr/SelfView";
import { errorStatus } from "@/components/staff-portal/shared";

export function PublicShell({ title, children }: { title: string; children: React.ReactNode }) {
  return <div className="min-h-[100dvh] bg-gradient-to-br from-slate-50 to-slate-100">
    <header className="border-b bg-card/80 backdrop-blur"><div className="max-w-3xl mx-auto flex items-center gap-3 px-4 h-16">
      <img src="/unique-homecare-logo-transparent.png" alt="Unique Homecare" className="h-9 w-auto" />
      <span className="text-sm text-muted-foreground border-l pl-3">{title}</span></div></header>
    <main className="max-w-3xl mx-auto px-4 py-8 space-y-6">{children}</main>
  </div>;
}

export function LinkProblem({ status, retry }: { status?: number; retry?: () => void }) {
  const gone = status === 401 || status === 403 || status === 404 || status === 410;
  return <div className="rounded-lg border bg-card p-6 space-y-2" role="alert">
    <p className="font-medium">{gone ? "This link is not valid any more" : "We couldn't load this page"}</p>
    <p className="text-sm text-muted-foreground">{gone ? "It may have expired, been replaced or been revoked. Ask Unique Homecare for a new link." : "Check your connection and try again."}</p>
    {!gone && retry && <Button variant="outline" onClick={retry} data-testid="button-retry-public">Try again</Button>}
  </div>;
}

export default function RecruitmentApply() {
  const token = useFragmentToken();
  const scope = useMemo(() => crypto.randomUUID(), [token]);
  return <ApplyInner key={scope} scope={scope} token={token} />;
}

function ApplyInner({ token, scope }: { token: string; scope: string }) {
  const qc = useQueryClient();
  const requestOpts = useMemo(() => ({ headers: { "X-Portal-Token": token } }), [token]);
  const key = useMemo(() => [...getGetApplicantWorkspaceQueryKey(), "access", scope] as const, [scope]);
  const { data: ws, isLoading, error, refetch, isFetching } = useGetApplicantWorkspace({ request: requestOpts, query: { queryKey: key, enabled: !!token, retry: false, gcTime: 0, placeholderData: undefined } });
  const command = useApplicantCommand({ request: requestOpts });

  const value = useMemo(() => ws && {
    ws, mode: "applicant" as const, meId: null, requestOpts,
    run: async (cmd: HrCommand, requestId: string) => {
      const r = await command.mutateAsync({ data: { ...cmd, requestId } });
      qc.setQueryData<PersonnelWorkspace>(key, r.workspace);
      return r;
    },
    refresh: () => void refetch(),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ws, requestOpts, key]);

  return <PublicShell title="Job application">
    <div className="space-y-1">
      <h1 className="text-2xl font-bold">Your application</h1>
      <p className="text-sm text-muted-foreground">Keep this page's link private — it is your access. Save as you go; nothing is sent until you press Submit.</p>
    </div>
    {!token ? <LinkProblem status={404} />
      : isLoading ? <div className="space-y-3" role="status" aria-label="Loading"><Skeleton className="h-10 w-1/2" /><Skeleton className="h-96 w-full" /></div>
      : error || !ws || !value ? <LinkProblem status={errorStatus(error)} retry={isFetching ? undefined : () => void refetch()} />
      : <HrProvider value={value}><SelfView ws={ws} /></HrProvider>}
    <Reg19Notice />
  </PublicShell>;
}
