import { useMemo, useRef, useState } from "react";
import { Link } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@workspace/replit-auth-web";
import {
  useGetStaffPortal, useCreateHealthRound, useCancelHealthRound, getGetStaffPortalQueryKey,
  type StaffPortal as StaffPortalData, type HealthRound,
} from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Skeleton } from "@/components/ui/skeleton";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { useToast } from "@/hooks/use-toast";
import { FolderOpen, HeartPulse, ClipboardList, Copy, Lock, ChevronRight, ShieldAlert, Mail } from "lucide-react";
import { EmailDialog } from "@/components/staff-portal/EmailDialog";
import { StatusPill, PrivacyPoints, formatDate, errorMessage, errorStatus } from "@/components/staff-portal/shared";


export const portalKey = (uid: string | undefined) => [...getGetStaffPortalQueryKey(), "user", uid ?? ""] as const;

export default function StaffPortal() {
  const { user } = useAuth();
  const [showArchived, setShowArchived] = useState(false);
  const { data, isLoading, isError, error, refetch, isFetching } = useGetStaffPortal({ query: { queryKey: portalKey(user?.id), enabled: !!user?.id, placeholderData: undefined } });
  const portal = data;

  if (isLoading) return <div className="space-y-4" role="status" aria-label="Loading staff portal">
    <Skeleton className="h-8 w-56" /><Skeleton className="h-24 w-full" /><Skeleton className="h-40 w-full" />
  </div>;

  if (isError || !portal) {
    const s = errorStatus(error);
    return <div className="rounded-lg border bg-card p-6 space-y-3 max-w-xl">
      {s === 401 || s === 403 ? <>
        <ShieldAlert className="w-6 h-6 text-muted-foreground" />
        <p role="alert" className="font-medium">Your access to the staff portal has changed.</p>
        <p className="text-sm text-muted-foreground">Sign in again or ask your manager to check your account.</p>
      </> : <p role="alert" className="text-sm text-destructive">Unable to load the staff portal.</p>}
      <Button variant="outline" onClick={() => void refetch()} disabled={isFetching} data-testid="button-retry-portal">Try again</Button>
    </div>;
  }

  const mine = portal.forms.filter((f) => f.isOwner);
  const team = portal.forms.filter((f) => !f.isOwner && (showArchived || !f.staffArchived));

  return <div className="space-y-8">
    {portal.canManage && <label className="flex items-center gap-2 text-sm">
      <Checkbox checked={showArchived} onCheckedChange={v => setShowArchived(v === true)} />
      Include archived staff in health records
    </label>}
    <header className="space-y-1">
      <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Staff portal</p>
      <h1 className="text-2xl font-bold">Your personal paperwork</h1>
      <p className="text-sm text-muted-foreground max-w-2xl">A private place to complete your own forms. Only you can edit them. Managers can read a form only after you submit it.</p>
    </header>

    <Link href="/staff-portal/hr" data-testid="link-hr-paperwork" className="flex items-center gap-4 rounded-lg border bg-card p-5 hover:bg-muted/50">
      <FolderOpen className="w-6 h-6 text-primary shrink-0" />
      <span className="flex-1"><span className="block font-semibold">{portal.canManage ? "Recruitment and personnel files" : "My HR paperwork"}</span>
        <span className="block text-sm text-muted-foreground">{portal.canManage ? "Applicants, references, checklists and manager verification." : "Documents, policies and checks your manager has asked for."}</span></span>
      <ChevronRight className="w-4 h-4 text-muted-foreground" />
    </Link>

    {portal.canManage && <Link href="/staff-management" className="block rounded-lg border bg-card p-5 hover:bg-muted/50">
      <span className="block font-semibold">Staff Management</span>
      <span className="text-sm text-muted-foreground">Add staff, archive leavers and restore accounts.</span>
    </Link>}
    <section aria-labelledby="my-forms" className="rounded-lg border bg-card">
      <div className="flex items-center gap-2 p-5 border-b">
        <HeartPulse className="w-5 h-5 text-primary" />
        <h2 id="my-forms" className="font-semibold">My health questionnaires</h2>
      </div>
      {mine.length ? <ul className="divide-y">
        {mine.map((f) => <li key={f.id}>
          <Link href={`/staff-portal/health/${f.id}`} data-testid={`link-my-form-${f.id}`} className="flex flex-wrap items-center justify-between gap-3 p-5 hover:bg-muted/50">
            <div className="min-w-0">
              <p className="font-medium">{f.title}</p>
              <p className="text-xs text-muted-foreground">Due {formatDate(f.dueDate)}{f.submittedAt ? ` · Sent ${formatDate(f.submittedAt)}` : ""}</p>
            </div>
            <span className="flex items-center gap-2"><StatusPill status={f.status} testId={`status-my-form-${f.id}`} /><ChevronRight className="w-4 h-4 text-muted-foreground" /></span>
          </Link>
        </li>)}
      </ul> : <div className="p-8 text-center space-y-1">
        <p className="font-medium">Nothing to complete</p>
        <p className="text-sm text-muted-foreground">When a manager assigns a health questionnaire, it will appear here.</p>
      </div>}
    </section>

    {portal.canManage && <ManagerPanel key={user?.id} portal={portal} uid={user?.id} />}
    {portal.canManage && <TeamForms forms={team} rounds={portal.rounds} />}
  </div>;
}

function ManagerPanel({ portal, uid }: { portal: StaffPortalData; uid: string | undefined }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [preview, setPreview] = useState(false);
  const [title, setTitle] = useState("Health questionnaire");
  const [dueDate, setDueDate] = useState("");
  const [instructions, setInstructions] = useState("");
  const [privacy, setPrivacy] = useState(false);
  const [countOk, setCountOk] = useState(false);
  const [formError, setFormError] = useState("");
  const requestId = useRef<string>(crypto.randomUUID());
  const create = useCreateHealthRound();
  const [cancelling, setCancelling] = useState<HealthRound | null>(null);
  const cancel = useCancelHealthRound();

  function reset() {
    setTitle("Health questionnaire"); setDueDate(""); setInstructions(""); setPrivacy(false); setCountOk(false); setFormError("");
    requestId.current = crypto.randomUUID();
  }

  async function submit() {
    setFormError("");
    if (!title.trim()) { setFormError("Add a title."); return; }
    try {
      const next = await create.mutateAsync({ data: { requestId: requestId.current, title: title.trim(), dueDate: dueDate || null, instructions: instructions.trim(), privacyConfirmed: true } });
      qc.setQueryData(portalKey(uid), next);
      toast({ title: "Questionnaire assigned", description: "Staff will see it in their portal when they sign in." });
      setOpen(false); reset();
    } catch (e) {
      // keep the same requestId so a retry cannot create a duplicate round
      setFormError(errorMessage(e, "Could not assign. Your details are kept — try again."));
    }
  }

  async function confirmCancel() {
    if (!cancelling) return;
    try {
      const next = await cancel.mutateAsync({ id: cancelling.id });
      qc.setQueryData(portalKey(uid), next);
      toast({ title: "Round cancelled" });
      setCancelling(null);
    } catch (e) {
      toast({ title: "Could not cancel", description: errorMessage(e, "Please try again."), variant: "destructive" });
      void qc.invalidateQueries({ queryKey: portalKey(uid) });
    }
  }

  const portalUrl = portal.portalUrl;

  return <section aria-labelledby="manage" className="rounded-lg border bg-card">
    <div className="flex flex-wrap items-center justify-between gap-3 p-5 border-b">
      <div className="flex items-center gap-2"><ClipboardList className="w-5 h-5 text-primary" /><h2 id="manage" className="font-semibold">Manage health rounds</h2></div>
      <div className="flex gap-2">
        <Button variant="outline" size="sm" onClick={() => setPreview(true)} data-testid="button-preview-template">Preview questions</Button>
        <Button size="sm" onClick={() => setOpen(true)} disabled={portal.eligibleRecipients === 0} data-testid="button-new-round">Assign to all staff</Button>
      </div>
    </div>
    <div className="p-5 space-y-4 text-sm">
      <p className="text-muted-foreground">
        <span className="font-medium text-foreground" data-testid="text-eligible-count">{portal.eligibleRecipients}</span> registered staff can receive a round
        {typeof portal.pendingInvites === "number" && portal.pendingInvites > 0 && <> · {portal.pendingInvites} pending invite{portal.pendingInvites === 1 ? "" : "s"} will not receive it until they register</>}.
      </p>
      <div className="rounded-md border bg-muted/30 p-3 space-y-2">
        <p className="text-xs text-muted-foreground">Rounds are assigned inside the app and nothing is sent automatically. You can email an individual reminder from Team paperwork after checking its preview, or share the portal link yourself.</p>
        {portalUrl ? <div className="flex gap-2">
          <Input readOnly value={portalUrl} className="font-mono text-xs" data-testid="input-portal-url" />
          <Button variant="outline" size="sm" data-testid="button-copy-url" onClick={() => {
            navigator.clipboard.writeText(portalUrl).then(() => toast({ title: "Link copied" }), () => toast({ title: "Copy failed", variant: "destructive" }));
          }}><Copy className="w-4 h-4 mr-1" />Copy</Button>
        </div> : <p className="text-xs text-muted-foreground">A shareable link appears once the app has a verified published address.</p>}
      </div>
      {portal.rounds.length ? <ul className="divide-y border rounded-md">
        {portal.rounds.map((r) => <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 p-3">
          <div><p className="font-medium">{r.title}</p><p className="text-xs text-muted-foreground">Due {formatDate(r.dueDate)} · Created {formatDate(r.createdAt)}</p></div>
          {r.status === "open"
            ? <Button variant="ghost" size="sm" className="text-destructive" onClick={() => setCancelling(r)} data-testid={`button-cancel-round-${r.id}`}>Cancel round</Button>
            : <StatusPill status="cancelled" />}
        </li>)}
      </ul> : <p className="text-muted-foreground">No rounds yet.</p>}
    </div>

    <Dialog open={open} onOpenChange={(o) => { if (!create.isPending) setOpen(o); }}>
      <DialogContent className="max-w-lg max-h-[90dvh] overflow-y-auto">
        <DialogHeader><DialogTitle>Assign health questionnaire</DialogTitle>
          <DialogDescription>Every registered staff member will get their own private form.</DialogDescription></DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1.5"><Label htmlFor="round-title">Title</Label>
            <Input id="round-title" maxLength={150} value={title} onChange={(e) => setTitle(e.target.value)} data-testid="input-round-title" /></div>
          <div className="space-y-1.5"><Label htmlFor="round-due">Due date (optional)</Label>
            <Input id="round-due" type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} data-testid="input-round-due" /></div>
          <div className="space-y-1.5"><Label htmlFor="round-ins">Instructions for staff</Label>
            <Textarea id="round-ins" maxLength={2000} rows={3} value={instructions} onChange={(e) => setInstructions(e.target.value)} data-testid="input-round-instructions" /></div>
          <label className="flex gap-2 items-start text-sm"><Checkbox checked={countOk} onCheckedChange={(v) => setCountOk(v === true)} data-testid="checkbox-confirm-count" />
            <span>I confirm this will be assigned to <strong>{portal.eligibleRecipients}</strong> registered staff.</span></label>
          <label className="flex gap-2 items-start text-sm"><Checkbox checked={privacy} onCheckedChange={(v) => setPrivacy(v === true)} data-testid="checkbox-confirm-privacy" />
            <span>I have documented a lawful basis and an appropriate special-category condition for this health information, a retention policy, and why all managers need access. I will use it only for workplace support. Managers see answers only after staff submit.</span></label>
          <p className="text-xs text-muted-foreground">Acknowledgement alone is not your organisation's legal basis. See the <a className="underline" href="https://ico.org.uk/for-organisations/uk-gdpr-guidance-and-resources/employment/information-about-workers-health/data-protection-and-workers-health-information" target="_blank" rel="noreferrer">ICO guidance on workers' health information</a>.</p>
          {formError && <p role="alert" className="text-sm text-destructive">{formError}</p>}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)} disabled={create.isPending}>Close</Button>
          <Button onClick={() => void submit()} disabled={!privacy || !countOk || create.isPending} data-testid="button-assign-round">{create.isPending ? "Assigning…" : formError ? "Retry" : "Assign"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>

    <Dialog open={preview} onOpenChange={setPreview}>
      <DialogContent className="max-w-lg max-h-[90dvh] overflow-y-auto">
        <DialogHeader><DialogTitle>Questions staff will see</DialogTitle><DialogDescription>Template version {portal.template.version}</DialogDescription></DialogHeader>
        <PrivacyPoints notice={portal.template.privacyNotice} />
        <ol className="list-decimal pl-5 space-y-2 text-sm">{portal.template.questions.map((q) => <li key={q.key}>{q.prompt}</li>)}</ol>
      </DialogContent>
    </Dialog>

    <AlertDialog open={!!cancelling} onOpenChange={(o) => { if (!o && !cancel.isPending) setCancelling(null); }}>
      <AlertDialogContent>
        <AlertDialogHeader><AlertDialogTitle>Cancel "{cancelling?.title}"?</AlertDialogTitle>
          <AlertDialogDescription>Unsubmitted forms in this round will close and staff can no longer edit them. This cannot be undone.</AlertDialogDescription></AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={cancel.isPending}>Keep round</AlertDialogCancel>
          <AlertDialogAction onClick={(e) => { e.preventDefault(); void confirmCancel(); }} disabled={cancel.isPending} data-testid="button-confirm-cancel-round">{cancel.isPending ? "Cancelling…" : "Cancel round"}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  </section>;
}

function TeamForms({ forms, rounds }: { forms: StaffPortalData["forms"]; rounds: HealthRound[] }) {
  const [reminding, setReminding] = useState<StaffPortalData["forms"][number] | null>(null);
  const byRound = useMemo(() => rounds.map((r) => ({ round: r, forms: forms.filter((f) => f.roundId === r.id) })), [rounds, forms]);
  return <section aria-labelledby="team" className="rounded-lg border bg-card">
    <div className="p-5 border-b">
      <h2 id="team" className="font-semibold">Team paperwork</h2>
      <p className="text-xs text-muted-foreground mt-1">"Submitted" means the staff member sent their form — not that anything has been checked or verified. Drafts stay private to their owner.</p>
    </div>
    {byRound.length === 0 ? <p className="p-5 text-sm text-muted-foreground">No team forms yet.</p> : byRound.map(({ round, forms: fs }) => {
      const sent = fs.filter((f) => f.status === "submitted").length;
      return <div key={round.id} className="border-b last:border-0">
        <div className="flex flex-wrap justify-between gap-2 px-5 py-3 bg-muted/30 text-sm">
          <span className="font-medium">{round.title}</span>
          <span className="text-muted-foreground" data-testid={`text-round-progress-${round.id}`}>{sent} of {fs.length} submitted</span>
        </div>
        <ul className="divide-y">{fs.map((f) => <li key={f.id} className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 text-sm">
          <span>{f.staffName}</span>
          <span className="flex items-center gap-3">
            <StatusPill status={f.status} testId={`status-team-form-${f.id}`} />
            {f.status === "submitted"
              ? <Link href={`/staff-portal/health/${f.id}`} className="text-primary text-xs font-medium hover:underline" data-testid={`link-team-form-${f.id}`}>Read answers</Link>
              : <span className="text-xs text-muted-foreground flex items-center gap-1"><Lock className="w-3 h-3" />Private</span>}
            {round.status === "open" && f.status !== "submitted" && !f.staffArchived &&
              <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={() => setReminding(f)} data-testid={`button-remind-form-${f.id}`}><Mail className="w-3.5 h-3.5 mr-1" />Email reminder</Button>}
          </span>
        </li>)}</ul>
      </div>;
    })}
    {reminding && <EmailDialog kind="health_reminder" targetId={reminding.id} title={`Email a reminder to ${reminding.staffName}`} onClose={() => setReminding(null)} />}
  </section>;
}
