import { useMemo, useState } from "react";
import { Link } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@workspace/replit-auth-web";
import { useGetPersonnelWorkspace, usePersonnelCommand, getGetPersonnelWorkspaceQueryKey, type PersonnelWorkspace } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { cn, copyToClipboard } from "@/lib/utils";
import { useToast } from "@/hooks/use-toast";
import { ArrowLeft, Search, UserPlus, ShieldAlert } from "lucide-react";
import { matchesItemFilter, HrProvider, useHrCommand, HrStatus, ShareUrlDialog, Reg19Notice, ErrorLine, type HrCommand } from "@/components/hr/core";
import { PersonManager } from "@/components/hr/PersonManager";
import { SelfView } from "@/components/hr/SelfView";
import { FormQuestionsDialog } from "@/components/hr/FormQuestionsDialog";
import { errorStatus } from "@/components/staff-portal/shared";

export default function StaffHr() {
  const qc = useQueryClient();
  const { user } = useAuth();
  const key = useMemo(() => [...getGetPersonnelWorkspaceQueryKey(), "user", user?.id ?? ""] as const, [user?.id]);
  const { data: ws, isLoading, isError, error, refetch, isFetching } = useGetPersonnelWorkspace({ query: { queryKey: key, enabled: !!user?.id, refetchInterval: 60000, placeholderData: undefined } });
  const command = usePersonnelCommand();

  const value = useMemo(() => ws && {
    ws, mode: ws.canManage ? "manager" as const : "staff" as const, meId: user?.id ?? null,
    run: async (cmd: HrCommand, requestId: string) => {
      const r = await command.mutateAsync({ data: { ...cmd, requestId } });
      qc.setQueryData<PersonnelWorkspace>(key, r.workspace);
      return r;
    },
    refresh: () => void refetch(),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ws, key]);

  return <div className="space-y-6">
    <Link href="/staff-portal" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground" data-testid="link-back-portal"><ArrowLeft className="w-4 h-4" />Staff portal</Link>
    <header className="space-y-1">
      <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Staff portal</p>
      <h1 className="text-2xl font-bold">{ws?.canManage ? "Recruitment and personnel files" : "My HR paperwork"}</h1>
      <p className="text-sm text-muted-foreground max-w-2xl">{ws?.canManage ? "Track what each person has sent and what you have verified. Received is not verified." : "Upload documents and complete forms your manager has asked for. Only you and managers can see them."}</p>
    </header>
    {isLoading ? <div className="space-y-3" role="status" aria-label="Loading"><Skeleton className="h-24 w-full" /><Skeleton className="h-64 w-full" /></div>
      : isError || !ws || !value ? <div className="rounded-lg border bg-card p-6 space-y-3 max-w-xl">
        {[401, 403].includes(errorStatus(error) ?? 0) ? <><ShieldAlert className="w-5 h-5 text-muted-foreground" /><p role="alert" className="font-medium">Your access has changed. Sign in again or ask your manager.</p></>
          : <p role="alert" className="text-sm text-destructive">Unable to load personnel files.</p>}
        <Button variant="outline" onClick={() => void refetch()} disabled={isFetching} data-testid="button-retry-hr">Try again</Button>
      </div>
      : <HrProvider key={user?.id} value={value}>
        {ws.canManage ? <ManagerView ws={ws} /> : <SelfView ws={ws} />}
        <Reg19Notice compact={!ws.canManage} />
      </HrProvider>}
  </div>;
}

function ManagerView({ ws }: { ws: PersonnelWorkspace }) {
  const { toast } = useToast();
  const [q, setQ] = useState("");
  // Deep links (e.g. from a leaver's handover checklist) open one person, including archived files.
  const [linked] = useState(() => {
    const raw = new URLSearchParams(window.location.search).get("person");
    const id = raw && /^[1-9]\d*$/.test(raw) ? Number(raw) : null;
    return id !== null && ws.people.some((p) => p.id === id) ? id : null;
  });
  const [stage, setStage] = useState(linked !== null ? "all" : "active");
  const [sel, setSel] = useState<number | null>(linked);
  const [inviting, setInviting] = useState(false);
  const [editingQuestions, setEditingQuestions] = useState(false);
  const stages = useMemo(() => Array.from(new Set(ws.people.map((p) => p.stage))).sort(), [ws.people]);
  const people = ws.people.filter((p) => (stage === "all" ||
    (stage.startsWith("f:") ? ws.items.some((i) => i.personId === p.id && matchesItemFilter(i, stage.slice(2) as Parameters<typeof matchesItemFilter>[1])) : (stage === "active" ? !["archived", "withdrawn", "rejected"].includes(p.stage) : p.stage === stage)))
    && (p.name + p.email + p.roleApplied).toLowerCase().includes(q.toLowerCase()));
  const selected = people.find((p) => p.id === sel) ?? null;
  const staffFormsUrl = `${ws.portalUrl.replace(/\/$/, "")}/hr`;

  return <div className="space-y-5">
    <section className="rounded-lg border bg-card p-5 space-y-3">
      <h2 className="font-semibold">Send application forms and paperwork</h2>
      <p className="text-sm text-muted-foreground">Existing staff use this link with their staff code and PIN to complete their own application and HR paperwork. New applicants need an individual private link.</p>
      <Input aria-label="Staff forms link" readOnly value={staffFormsUrl} onFocus={e => e.currentTarget.select()} />
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" onClick={() => void copyToClipboard(staffFormsUrl).then(() => toast({ title: "Staff forms link copied" }), () => toast({ title: "Select and copy the link above", variant: "destructive" }))}>Copy staff forms link</Button>
        <Button onClick={() => setInviting(true)}>Create applicant link</Button>
      </div>
      <p className="text-xs text-muted-foreground">Copy and send the link yourself. Nothing is emailed automatically.</p>
    </section>
    <section className="rounded-lg border bg-card p-5 flex flex-wrap items-center justify-between gap-3">
      <div className="space-y-1 max-w-2xl">
        <h2 className="font-semibold">Your organisation's form questions</h2>
        <p className="text-sm text-muted-foreground">Add your own questions to the online HR forms. You preview every change before it applies, and anything already started or submitted keeps its original questions.</p>
      </div>
      <Button variant="outline" onClick={() => setEditingQuestions(true)} data-testid="button-manage-form-questions">Manage form questions</Button>
    </section>
    {editingQuestions && <FormQuestionsDialog onClose={() => setEditingQuestions(false)} />}
    <div className="grid lg:grid-cols-[320px_1fr] gap-6 items-start">
    <aside className={cn("rounded-lg border bg-card", selected && "hidden lg:block")}>
      <div className="p-3 border-b space-y-2">
        <Button className="w-full" size="sm" onClick={() => setInviting(true)} data-testid="button-invite-applicant"><UserPlus className="w-4 h-4 mr-1" />Invite applicant</Button>
        <div className="relative"><Search className="w-4 h-4 absolute left-2.5 top-2.5 text-muted-foreground" /><Input className="pl-8" placeholder="Search people" value={q} onChange={(e) => setQ(e.target.value)} data-testid="input-search-people" /></div>
        <select className="h-9 w-full rounded-md border bg-background px-2 text-sm" value={stage} onChange={(e) => setStage(e.target.value)} data-testid="select-stage-filter">
          <option value="active">Active</option><option value="f:outstanding">Has outstanding items</option><option value="f:renewals">Renewals due in 30 days</option><option value="f:expired">Has expired items</option><option value="f:retention">Retention review due</option><option value="all">All</option>{stages.map((s) => <option key={s} value={s}>{s.replace(/_/g, " ")}</option>)}</select>
      </div>
      {people.length === 0 ? <p className="p-6 text-sm text-center text-muted-foreground">{ws.people.length ? "No one matches." : "No applicants or staff files yet. Invite an applicant to begin."}</p>
        : <ul className="divide-y max-h-[70dvh] overflow-y-auto">{people.map((p) => {
          const open = ws.items.filter((i) => i.personId === p.id && !i.archived && i.status !== "verified" && i.status !== "not_applicable").length;
          return <li key={p.id}><button type="button" onClick={() => setSel(p.id)} data-testid={`button-person-${p.id}`}
            className={cn("w-full text-left p-3 hover:bg-muted/50 flex items-start justify-between gap-2", sel === p.id && "bg-muted")}>
            <span className="min-w-0"><span className="block font-medium truncate">{p.name}</span><span className="block text-xs text-muted-foreground truncate">{p.roleApplied} · {open} unverified</span></span>
            <HrStatus status={p.stage} /></button></li>;
        })}</ul>}
    </aside>
    <div className={cn(!selected && "hidden lg:block")}>
      {selected ? <>
        <Button variant="ghost" size="sm" className="lg:hidden mb-2" onClick={() => setSel(null)}><ArrowLeft className="w-4 h-4 mr-1" />All people</Button>
        <PersonManager key={selected.id} person={selected} />
      </> : <div className="rounded-lg border border-dashed p-10 text-center text-sm text-muted-foreground">Select a person to see their checklist, application and references.</div>}
    </div>
    {inviting && <InviteDialog portalUrl={ws.portalUrl} onClose={() => setInviting(false)} />}
    </div>
  </div>;
}

function InviteDialog({ onClose }: { portalUrl: string; onClose: () => void }) {
  const cmd = useHrCommand();
  const [f, setF] = useState({ name: "", email: "", roleApplied: "Care Assistant" });
  const [share, setShare] = useState<string | null>(null);
  if (share) return <ShareUrlDialog url={share} title="Applicant link created" onClose={onClose} />;
  return <Dialog open onOpenChange={(o) => !o && !cmd.busy && onClose()}>
    <DialogContent><DialogHeader><DialogTitle>Invite an applicant</DialogTitle>
      <DialogDescription>Creates a private application link and the standard recruitment checklist. Applicants never get a normal sign-in until you create a staff account.</DialogDescription></DialogHeader>
      <form id="invite-form" className="space-y-3" onSubmit={async (e) => {
        e.preventDefault();
        const r = await cmd.exec({ action: "invite", name: f.name.trim(), email: f.email.trim(), roleApplied: f.roleApplied.trim() });
        if (r) { if (r.shareUrl) setShare(r.shareUrl); else onClose(); }
      }}>
        <div className="space-y-1.5"><Label htmlFor="inv-name">Full name</Label><Input id="inv-name" required maxLength={200} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} data-testid="input-invite-name" /></div>
        <div className="space-y-1.5"><Label htmlFor="inv-email">Email</Label><Input id="inv-email" type="email" required value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} data-testid="input-invite-email" /></div>
        <div className="space-y-1.5"><Label htmlFor="inv-role">Role applied for</Label><Input id="inv-role" required maxLength={150} value={f.roleApplied} onChange={(e) => setF({ ...f, roleApplied: e.target.value })} data-testid="input-invite-role" /></div>
        <ErrorLine error={cmd.error} />
      </form>
      <DialogFooter><Button variant="outline" onClick={onClose} disabled={cmd.busy}>Cancel</Button>
        <Button type="submit" form="invite-form" disabled={cmd.busy} data-testid="button-confirm-invite">{cmd.busy ? "Creating…" : "Create link"}</Button></DialogFooter>
    </DialogContent>
  </Dialog>;
}
