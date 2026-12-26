import { useEffect, useMemo, useState } from "react";
import { Link } from "wouter";
import {
  getGetMonthlyAuditOverviewQueryKey,
  getGetMonthlyAuditQueryKey,
  useCreateMonthlyAudit,
  useCreateMonthlyAuditAction,
  useDeleteMonthlyAudit,
  useDeleteMonthlyAuditAction,
  useGetMonthlyAudit,
  useGetMonthlyAuditOverview,
  useSignOffMonthlyAudit,
  useUpdateMonthlyAudit,
  useUpdateMonthlyAuditAction,
  useUpdateMonthlyAuditCheck,
} from "@workspace/api-client-react";
import type {
  MonthlyAudit,
  MonthlyAuditAction,
  MonthlyAuditCheck,
  MonthlyAuditSummary,
} from "@workspace/api-client-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { downloadMonthlyAuditTemplatePdf, getMonthlyAuditTemplateCsvUrl } from "@/lib/inspector-exports-pdf";
import { format } from "date-fns";
import {
  AlertTriangle,
  CalendarDays,
  Check,
  ChevronRight,
  ClipboardCheck,
  Clock3,
  FileText,
  Loader2,
  Plus,
  Search,
  ListChecks,
  ShieldCheck,
  Trash2,
  UserRound,
  X,
} from "lucide-react";
import { useAuth } from "@workspace/replit-auth-web";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { EmptyState } from "@/components/shared/EmptyState";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { NarrativeAssist } from "@/components/NarrativeAssist";
import { useToast } from "@/hooks/use-toast";

const CHECK_STATUSES = [
  { value: "pending", label: "Pending" },
  { value: "pass", label: "Pass" },
  { value: "concern", label: "Concern" },
  { value: "not_applicable", label: "Not applicable" },
] as const;

const MONTH_FORMAT = "yyyy-MM";

function thisMonth() {
  return format(new Date(), MONTH_FORMAT);
}

function errorMessage(error: unknown) {
  if (error && typeof error === "object") {
    const data = (error as { data?: unknown }).data;
    if (data && typeof data === "object" && typeof (data as { error?: unknown }).error === "string") {
      return (data as { error: string }).error;
    }
    if (typeof (error as { message?: unknown }).message === "string") {
      return (error as { message: string }).message;
    }
  }
  return "Something went wrong. Please try again.";
}

function statusLabel(status: string) {
  if (status === "in_progress") return "In progress";
  if (status === "completed") return "Completed";
  return "Draft";
}

function statusClass(status: string) {
  if (status === "completed") return "border-emerald-200 bg-emerald-50 text-emerald-700";
  if (status === "in_progress") return "border-blue-200 bg-blue-50 text-blue-700";
  return "border-amber-200 bg-amber-50 text-amber-700";
}

function checkClass(status: string) {
  if (status === "pass") return "border-emerald-200 bg-emerald-50";
  if (status === "concern") return "border-rose-200 bg-rose-50";
  if (status === "not_applicable") return "border-slate-200 bg-slate-50";
  return "border-border bg-card";
}

function formatDate(value: unknown) {
  if (!value) return "";
  const date = new Date(String(value));
  return Number.isNaN(date.getTime()) ? String(value) : format(date, "d MMM yyyy");
}

function ActionEditor({
  audit,
  check,
  action,
  open,
  onClose,
  onSaved,
}: {
  audit: MonthlyAudit;
  check?: MonthlyAuditCheck;
  action?: MonthlyAuditAction;
  open: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { toast } = useToast();
  const createAction = useCreateMonthlyAuditAction();
  const updateAction = useUpdateMonthlyAuditAction();
  const [title, setTitle] = useState("");
  const [owner, setOwner] = useState("");
  const [deadline, setDeadline] = useState("");
  const [notes, setNotes] = useState("");

  useEffect(() => {
    if (!open) return;
    setTitle(action?.title ?? "");
    setOwner(action?.owner ?? "");
    setDeadline(action?.deadline ? String(action.deadline).slice(0, 10) : "");
    setNotes(action?.notes ?? "");
  }, [action, open]);

  function save() {
    if (!title.trim() || !owner.trim() || !deadline || (!action && !check)) {
      toast({ title: "Title, owner, and deadline are required.", variant: "destructive" });
      return;
    }
    const onSuccess = () => {
      toast({ title: action ? "Action updated" : "Action added" });
      onSaved();
      onClose();
    };
    const onError = (error: unknown) => toast({ title: errorMessage(error), variant: "destructive" });
    if (action) {
      updateAction.mutate(
        {
          id: audit.id,
          actionId: action.id,
          data: {
            title: title.trim(),
            owner: owner.trim(),
            deadline,
            notes: notes.trim() || null,
          },
        },
        { onSuccess, onError },
      );
    } else {
      createAction.mutate(
        {
          id: audit.id,
          data: {
            checkId: check!.id,
            title: title.trim(),
            owner: owner.trim(),
            deadline,
            notes: notes.trim() || undefined,
          },
        },
        { onSuccess, onError },
      );
    }
  }

  const saving = createAction.isPending || updateAction.isPending;
  return (
    <Dialog open={open} onOpenChange={(value) => !value && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{action ? "Edit action" : "Add action"}</DialogTitle>
          <DialogDescription>
            {check ? `Action for: ${check.label}` : "Keep the concern accountable with a named owner and deadline."}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="monthly-action-title">Action</Label>
            <Input id="monthly-action-title" value={title} onChange={(event) => setTitle(event.target.value)} placeholder="What needs to happen?" />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="monthly-action-owner">Owner</Label>
              <Input id="monthly-action-owner" value={owner} onChange={(event) => setOwner(event.target.value)} placeholder="Person responsible" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="monthly-action-deadline">Deadline</Label>
              <Input id="monthly-action-deadline" type="date" value={deadline} onChange={(event) => setDeadline(event.target.value)} />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="monthly-action-notes">Action notes</Label>
            <Textarea id="monthly-action-notes" value={notes} onChange={(event) => setNotes(event.target.value)} placeholder="What will be checked or evidenced?" rows={3} />
            <NarrativeAssist label="Action notes" value={notes} onApply={setNotes} disabled={saving} />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={save} disabled={saving}>
            {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            {action ? "Save action" : "Add action"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function AuditEditor({
  audit,
  month,
  open,
  onClose,
  onSaved,
}: {
  audit?: MonthlyAuditSummary;
  month: string;
  open: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { toast } = useToast();
  const createAudit = useCreateMonthlyAudit();
  const updateAudit = useUpdateMonthlyAudit();
  const [clientName, setClientName] = useState("");
  const [clientIdentifier, setClientIdentifier] = useState("");
  const [auditMonth, setAuditMonth] = useState(month);
  const [notes, setNotes] = useState("");

  useEffect(() => {
    if (!open) return;
    setClientName(audit?.clientName ?? "");
    setClientIdentifier(audit?.clientIdentifier ?? "");
    setAuditMonth(audit?.month ?? month);
    setNotes(audit?.notes ?? "");
  }, [audit, month, open]);

  function save() {
    if (!clientName.trim() || !/^\d{4}-(0[1-9]|1[0-2])$/.test(auditMonth)) {
      toast({ title: "Client name and a valid month are required.", variant: "destructive" });
      return;
    }
    const onSuccess = () => {
      toast({ title: audit ? "Audit updated" : "Audit created" });
      onSaved();
      onClose();
    };
    const onError = (error: unknown) => toast({ title: errorMessage(error), variant: "destructive" });
    if (audit) {
      updateAudit.mutate(
        {
          id: audit.id,
          data: {
            clientName: clientName.trim(),
            clientIdentifier: clientIdentifier.trim() || null,
            month: auditMonth,
            notes: notes.trim() || null,
          },
        },
        { onSuccess, onError },
      );
    } else {
      createAudit.mutate(
        {
          data: {
            clientName: clientName.trim(),
            clientIdentifier: clientIdentifier.trim() || undefined,
            month: auditMonth,
          },
        },
        { onSuccess, onError },
      );
    }
  }

  const saving = createAudit.isPending || updateAudit.isPending;
  return (
    <Dialog open={open} onOpenChange={(value) => !value && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{audit ? "Edit monthly audit" : "Start monthly audit"}</DialogTitle>
          <DialogDescription>
            A new audit starts with every checklist item pending. Nothing is treated as passed until reviewed.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="monthly-client-name">Client name</Label>
            <Input id="monthly-client-name" value={clientName} onChange={(event) => setClientName(event.target.value)} placeholder="Client name" autoFocus />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="monthly-client-identifier">Client identifier <span className="font-normal text-muted-foreground">(optional)</span></Label>
              <Input id="monthly-client-identifier" value={clientIdentifier} onChange={(event) => setClientIdentifier(event.target.value)} placeholder="Local identifier" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="monthly-audit-month">Month</Label>
              <Input id="monthly-audit-month" type="month" value={auditMonth} onChange={(event) => setAuditMonth(event.target.value)} />
            </div>
          </div>
          {audit && (
            <div className="space-y-1.5">
              <Label htmlFor="monthly-audit-notes">Overall findings</Label>
              <Textarea id="monthly-audit-notes" value={notes} onChange={(event) => setNotes(event.target.value)} placeholder="Summary or context for this audit" rows={3} />
              <NarrativeAssist label="Overall findings" value={notes} onApply={setNotes} disabled={saving} />
            </div>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={save} disabled={saving}>
            {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            {audit ? "Save changes" : "Start audit"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function CheckRow({
  audit,
  check,
  onUpdated,
  onAddAction,
}: {
  audit: MonthlyAudit;
  check: MonthlyAuditCheck;
  onUpdated: () => void;
  onAddAction: (check: MonthlyAuditCheck) => void;
}) {
  const { toast } = useToast();
  const updateCheck = useUpdateMonthlyAuditCheck();
  const [notes, setNotes] = useState(check.notes ?? "");

  useEffect(() => setNotes(check.notes ?? ""), [check.notes]);

  function update(status: string) {
    updateCheck.mutate(
      { id: audit.id, checkId: check.id, data: { status: status as "pending" | "pass" | "concern" | "not_applicable", notes: notes.trim() || null } },
      {
        onSuccess: onUpdated,
        onError: (error) => toast({ title: errorMessage(error), variant: "destructive" }),
      },
    );
  }

  function saveNotes() {
    update(check.status);
  }

  return (
    <div className={`rounded-lg border p-4 ${checkClass(check.status)}`}>
      <div className="flex flex-col gap-3">
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 gap-3">
            <div className="mt-0.5 rounded-full bg-background/80 p-1.5">
              {check.status === "pass" ? <Check className="h-4 w-4 text-emerald-600" /> : check.status === "concern" ? <AlertTriangle className="h-4 w-4 text-rose-600" /> : <ClipboardCheck className="h-4 w-4 text-muted-foreground" />}
            </div>
            <p className="text-sm font-medium leading-6">{check.label}</p>
          </div>
          <Select value={check.status} onValueChange={update} disabled={updateCheck.isPending}>
            <SelectTrigger aria-label={`Status for ${check.label}`} className="w-[148px] shrink-0 bg-background">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {CHECK_STATUSES.map((status) => <SelectItem key={status.value} value={status.value}>{status.label}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-2">
          <Label htmlFor={`check-notes-${check.id}`} className="text-xs text-muted-foreground">Notes / evidence</Label>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Textarea id={`check-notes-${check.id}`} value={notes} onChange={(event) => setNotes(event.target.value)} placeholder={check.status === "concern" ? "Document the concern and what was observed." : "Optional supporting note"} rows={2} className="min-h-0 flex-1 bg-background" />
            <Button variant="outline" size="sm" onClick={saveNotes} disabled={updateCheck.isPending} className="self-end sm:self-center">Save note</Button>
          </div>
          <NarrativeAssist label={`${check.label}: Notes / evidence`} value={notes} onApply={setNotes} disabled={updateCheck.isPending} />
        </div>
        {check.status === "concern" && (
          <Button variant="outline" size="sm" onClick={() => onAddAction(check)} className="w-fit border-rose-200 bg-background text-rose-700 hover:bg-rose-100">
            <Plus className="mr-1.5 h-3.5 w-3.5" /> Add accountable action
          </Button>
        )}
      </div>
    </div>
  );
}

function ActionRow({
  audit,
  action,
  onUpdated,
  onEdit,
  onDelete,
}: {
  audit: MonthlyAudit;
  action: MonthlyAuditAction;
  onUpdated: () => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const { toast } = useToast();
  const updateAction = useUpdateMonthlyAuditAction();
  const overdue = !action.completed && String(action.deadline) < new Date().toISOString().slice(0, 10);
  function toggle() {
    updateAction.mutate(
      { id: audit.id, actionId: action.id, data: { completed: !action.completed } },
      { onSuccess: onUpdated, onError: (error) => toast({ title: errorMessage(error), variant: "destructive" }) },
    );
  }
  return (
    <div className="flex flex-col gap-3 rounded-lg border bg-card p-4 sm:flex-row sm:items-start">
      <button type="button" onClick={toggle} disabled={updateAction.isPending} aria-label={action.completed ? `Mark ${action.title} incomplete` : `Mark ${action.title} complete`} className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md border ${action.completed ? "border-emerald-500 bg-emerald-500 text-white" : "border-input bg-background"}`}>
        {action.completed && <Check className="h-4 w-4" />}
      </button>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <p className={`font-medium ${action.completed ? "text-muted-foreground line-through" : ""}`}>{action.title}</p>
          {overdue && <Badge variant="destructive">Overdue</Badge>}
        </div>
        <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1"><UserRound className="h-3.5 w-3.5" /> {action.owner}</span>
          <span className="inline-flex items-center gap-1"><CalendarDays className="h-3.5 w-3.5" /> Due {formatDate(action.deadline)}</span>
        </div>
        {action.notes && <p className="mt-2 text-sm text-muted-foreground">{action.notes}</p>}
      </div>
      <div className="flex shrink-0 gap-1 self-end sm:self-start">
        <Button variant="ghost" size="sm" onClick={onEdit}>Edit</Button>
        <Button variant="ghost" size="icon" onClick={onDelete} aria-label={`Delete ${action.title}`} className="text-muted-foreground hover:text-destructive"><Trash2 className="h-4 w-4" /></Button>
      </div>
    </div>
  );
}

function AuditDetail({
  id,
  open,
  onClose,
  onChanged,
}: {
  id: number | null;
  open: boolean;
  onClose: () => void;
  onChanged: () => void;
}) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { data: audit, isLoading, isError, error, refetch } = useGetMonthlyAudit(id ?? 0, { query: { enabled: open && id !== null, queryKey: getGetMonthlyAuditQueryKey(id ?? 0) } });
  const signoff = useSignOffMonthlyAudit();
  const deleteAction = useDeleteMonthlyAuditAction();
  const [actionCheck, setActionCheck] = useState<MonthlyAuditCheck>();
  const [editingAction, setEditingAction] = useState<MonthlyAuditAction>();
  const [actionToDelete, setActionToDelete] = useState<MonthlyAuditAction>();
  const [showSignoff, setShowSignoff] = useState(false);

  function refresh() {
    if (id !== null) queryClient.invalidateQueries({ queryKey: getGetMonthlyAuditQueryKey(id) });
    onChanged();
  }

  function doSignoff() {
    if (id === null) return;
    signoff.mutate(
      { id, data: {} },
      {
        onSuccess: () => {
          toast({ title: "Audit signed off" });
          setShowSignoff(false);
          refresh();
        },
        onError: (signoffError) => toast({ title: errorMessage(signoffError), variant: "destructive" }),
      },
    );
  }

  function doDeleteAction() {
    if (!audit || !actionToDelete) return;
    deleteAction.mutate(
      { id: audit.id, actionId: actionToDelete.id },
      {
        onSuccess: () => {
          toast({ title: "Action deleted" });
          setActionToDelete(undefined);
          refresh();
        },
        onError: (deleteError) => toast({ title: errorMessage(deleteError), variant: "destructive" }),
      },
    );
  }

  const pendingChecks = audit?.checks.filter((check) => check.status === "pending").length ?? 0;
  const concernChecks = audit?.checks.filter((check) => check.status === "concern") ?? [];
  const actionedConcernIds = new Set(audit?.actions.map((action) => action.checkId) ?? []);
  const ready = Boolean(audit && pendingChecks === 0 && concernChecks.every((check) => check.notes?.trim() && actionedConcernIds.has(check.id)));

  return (
    <>
      <Dialog open={open} onOpenChange={(value) => !value && onClose()}>
        <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-4xl">
          <DialogHeader>
            {isLoading ? <Skeleton className="h-7 w-64" /> : <DialogTitle className="flex flex-wrap items-center gap-2 pr-8">{audit?.clientName ?? "Monthly audit"} {audit && <Badge variant="outline" className={statusClass(audit.status)}>{statusLabel(audit.status)}</Badge>}</DialogTitle>}
            <DialogDescription>
              {audit ? <span className="inline-flex flex-wrap items-center gap-x-3 gap-y-1"><span>{audit.month}</span>{audit.clientIdentifier && <span>Identifier: {audit.clientIdentifier}</span>}</span> : "Review care logs and medication administration records."}
            </DialogDescription>
          </DialogHeader>
          {isLoading && <div className="space-y-3"><Skeleton className="h-20 w-full" /><Skeleton className="h-20 w-full" /><Skeleton className="h-20 w-full" /></div>}
          {isError && (
            <Alert variant="destructive">
              <AlertTriangle className="h-4 w-4" />
              <AlertTitle>Could not load this audit</AlertTitle>
              <AlertDescription className="flex flex-wrap items-center gap-3">{errorMessage(error)} <Button variant="outline" size="sm" onClick={() => refetch()}>Try again</Button></AlertDescription>
            </Alert>
          )}
          {audit && !isLoading && !isError && (
            <div className="space-y-6">
              <div className="grid gap-3 sm:grid-cols-3">
                <div className="rounded-lg border bg-muted/30 p-3"><p className="text-xs text-muted-foreground">Checklist answered</p><p className="mt-1 text-xl font-semibold">{audit.checks.filter((check) => check.status !== "pending").length} <span className="text-sm font-normal text-muted-foreground">of {audit.checks.length}</span></p></div>
                <div className="rounded-lg border bg-muted/30 p-3"><p className="text-xs text-muted-foreground">Concerns</p><p className="mt-1 text-xl font-semibold">{concernChecks.length}</p></div>
                <div className="rounded-lg border bg-muted/30 p-3"><p className="text-xs text-muted-foreground">Outstanding actions</p><p className="mt-1 text-xl font-semibold">{audit.actions.filter((action) => !action.completed).length}</p></div>
              </div>
              <section aria-labelledby="care-log-checks">
                <div className="mb-3"><h3 id="care-log-checks" className="font-semibold">Care logs</h3><p className="text-sm text-muted-foreground">Check completeness, accuracy, and outcomes without assuming a pass.</p></div>
                <div className="space-y-3">{audit.checks.filter((check) => check.section === "care_logs").map((check) => <CheckRow key={check.id} audit={audit} check={check} onUpdated={refresh} onAddAction={setActionCheck} />)}</div>
              </section>
              <section aria-labelledby="mar-checks">
                <div className="mb-3"><h3 id="mar-checks" className="font-semibold">Medication administration records</h3><p className="text-sm text-muted-foreground">Check MAR completion, signatures, and exceptions.</p></div>
                <div className="space-y-3">{audit.checks.filter((check) => check.section === "medication_records").map((check) => <CheckRow key={check.id} audit={audit} check={check} onUpdated={refresh} onAddAction={setActionCheck} />)}</div>
              </section>
              <section aria-labelledby="audit-actions">
                <div className="mb-3 flex flex-wrap items-start justify-between gap-3"><div><h3 id="audit-actions" className="font-semibold">Actions</h3><p className="text-sm text-muted-foreground">Every concern needs a documented, owned action before sign-off.</p></div></div>
                {audit.actions.length === 0 ? <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">No actions recorded. Add one from a concern above.</p> : <div className="space-y-3">{audit.actions.map((action) => <ActionRow key={action.id} audit={audit} action={action} onUpdated={refresh} onEdit={() => setEditingAction(action)} onDelete={() => setActionToDelete(action)} />)}</div>}
              </section>
              {audit.signedOffAt && <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800"><p className="font-semibold">Signed off by {audit.signedOffByName ?? "manager"}</p><p className="mt-1">Recorded {formatDate(audit.signedOffAt)}. Any edit will reopen this audit and clear the sign-off.</p></div>}
              {audit.notes && <div className="rounded-lg border bg-muted/30 p-4"><p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Overall findings</p><p className="mt-2 whitespace-pre-wrap text-sm">{audit.notes}</p></div>}
            </div>
          )}
          <DialogFooter className="flex-col-reverse gap-2 sm:flex-row sm:justify-between">
            <Button variant="outline" onClick={onClose}>Close</Button>
            {audit && !audit.signedOffAt && <Button onClick={() => setShowSignoff(true)} disabled={!ready || signoff.isPending} title={!ready ? "Answer every check, document concerns, and add actions before sign-off." : undefined}><ShieldCheck className="mr-2 h-4 w-4" /> Sign off audit</Button>}
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {audit && <ActionEditor audit={audit} check={actionCheck} action={editingAction} open={Boolean(actionCheck || editingAction)} onClose={() => { setActionCheck(undefined); setEditingAction(undefined); }} onSaved={refresh} />}
      <AlertDialog open={Boolean(actionToDelete)} onOpenChange={(value) => !value && setActionToDelete(undefined)}>
        <AlertDialogContent>
          <AlertDialogHeader><AlertDialogTitle>Delete this action?</AlertDialogTitle><AlertDialogDescription>{actionToDelete?.title} will be permanently removed. This cannot be undone.</AlertDialogDescription></AlertDialogHeader>
          <AlertDialogFooter><AlertDialogCancel>Cancel</AlertDialogCancel><AlertDialogAction className="bg-destructive text-destructive-foreground hover:bg-destructive/90" onClick={doDeleteAction}>{deleteAction.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Delete action</AlertDialogAction></AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog open={showSignoff} onOpenChange={setShowSignoff}>
        <AlertDialogContent>
          <AlertDialogHeader><AlertDialogTitle>Sign off this audit?</AlertDialogTitle><AlertDialogDescription>This records your manager identity and time as the accountable sign-off. Later edits will reopen the audit and clear this sign-off.</AlertDialogDescription></AlertDialogHeader>
          <AlertDialogFooter><AlertDialogCancel>Cancel</AlertDialogCancel><AlertDialogAction onClick={doSignoff} disabled={signoff.isPending}>{signoff.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Confirm sign-off</AlertDialogAction></AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

function SummaryCard({ audit, onOpen }: { audit: MonthlyAuditSummary; onOpen: () => void }) {
  return (
    <button type="button" onClick={onOpen} className="group w-full rounded-xl border bg-card p-4 text-left shadow-sm transition hover:border-primary/50 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0"><p className="truncate font-semibold">{audit.clientName}</p>{audit.clientIdentifier && <p className="mt-0.5 truncate text-xs text-muted-foreground">{audit.clientIdentifier}</p>}</div>
        <Badge variant="outline" className={`shrink-0 ${statusClass(audit.status)}`}>{statusLabel(audit.status)}</Badge>
      </div>
      <div className="mt-4 grid grid-cols-3 gap-2 border-t pt-3 text-xs">
        <div><p className="text-muted-foreground">Checks</p><p className="mt-1 font-medium">{audit.answeredCount}/{audit.checkCount}</p></div>
        <div><p className="text-muted-foreground">Concerns</p><p className="mt-1 font-medium">{audit.concernCount}</p></div>
        <div><p className="text-muted-foreground">Open actions</p><p className={`mt-1 font-medium ${audit.overdueActionCount > 0 ? "text-destructive" : ""}`}>{audit.outstandingActionCount}{audit.overdueActionCount > 0 && <span className="ml-1">({audit.overdueActionCount} overdue)</span>}</p></div>
      </div>
      <span className="mt-4 inline-flex items-center text-xs font-medium text-primary">Open audit <ChevronRight className="ml-1 h-3.5 w-3.5 transition group-hover:translate-x-0.5" /></span>
    </button>
  );
}


// KLO70_BULK_RM_SIGNOFF: manager-only bulk RM sign-off toolbar, checkboxes and confirmation dialog.
type BulkSignoffResult = {
  signedCount: number;
  skippedCount: number;
  signedOffByName?: string;
  results: Array<{ id: number; clientName: string | null; month: string | null; outcome: "signed" | "skipped"; reason: string | null }>;
};

function isUnsignedAudit(audit: MonthlyAuditSummary) {
  return audit.status !== "completed" && !audit.signedOffAt;
}

function BulkSignoffBar({
  unsignedAudits,
  selectedIds,
  onSelectAllUnsigned,
  onSelectAllReady,
  onClear,
  onOpenConfirm,
}: {
  unsignedAudits: MonthlyAuditSummary[];
  selectedIds: Set<number>;
  onSelectAllUnsigned: () => void;
  onSelectAllReady: () => void;
  onClear: () => void;
  onOpenConfirm: () => void;
}) {
  const readyCount = unsignedAudits.filter((audit) => audit.outstandingActionCount === 0).length;
  return (
    <div className="flex flex-col gap-3 rounded-xl border border-primary/30 bg-primary/5 p-4 sm:flex-row sm:items-center sm:justify-between" data-testid="bulk-signoff-bar">
      <div className="flex items-start gap-2">
        <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-primary" />
        <div>
          <p className="font-semibold">Bulk RM Sign Off</p>
          <p className="text-xs text-muted-foreground">{unsignedAudits.length} unsigned audit{unsignedAudits.length === 1 ? "" : "s"} shown · {readyCount} with 0 open actions · {selectedIds.size} selected. Tick the audits on the cards below.</p>
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" size="sm" onClick={onSelectAllUnsigned}><ListChecks className="mr-1.5 h-4 w-4" /> Select all unsigned</Button>
        <Button type="button" variant="outline" size="sm" onClick={onSelectAllReady} disabled={readyCount === 0}>Select all ready (0 open actions)</Button>
        {selectedIds.size > 0 && <Button type="button" variant="ghost" size="sm" onClick={onClear}><X className="mr-1.5 h-4 w-4" /> Clear selection</Button>}
        <Button type="button" size="sm" onClick={onOpenConfirm} disabled={selectedIds.size === 0}><ShieldCheck className="mr-1.5 h-4 w-4" /> Bulk RM Sign Off ({selectedIds.size} selected)</Button>
      </div>
    </div>
  );
}

function BulkSignoffDialog({
  open,
  audits,
  pending,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  audits: MonthlyAuditSummary[];
  pending: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const withOpenActions = audits.filter((audit) => audit.outstandingActionCount > 0).length;
  const incomplete = audits.filter((audit) => audit.answeredCount < audit.checkCount).length;
  return (
    <Dialog open={open} onOpenChange={(value) => { if (!value && !pending) onCancel(); }}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Bulk RM Sign Off — {audits.length} audit{audits.length === 1 ? "" : "s"}</DialogTitle>
          <DialogDescription>This records your manager identity and time as the accountable sign-off on each audit listed below. Later edits will reopen an audit and clear its sign-off. Audits that are not ready (unanswered checks, concerns without notes or without an action) or already signed off are skipped automatically.</DialogDescription>
        </DialogHeader>
        {(withOpenActions > 0 || incomplete > 0) && (
          <div className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <div>
              {withOpenActions > 0 && <p><strong>{withOpenActions}</strong> selected audit{withOpenActions === 1 ? " still has" : "s still have"} open actions.</p>}
              {incomplete > 0 && <p><strong>{incomplete}</strong> selected audit{incomplete === 1 ? " has" : "s have"} unanswered checklist items and will be skipped.</p>}
            </div>
          </div>
        )}
        <ul className="max-h-64 space-y-2 overflow-y-auto rounded-lg border p-3 text-sm">
          {audits.map((audit) => (
            <li key={audit.id} className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-medium">{audit.clientName} <span className="font-normal text-muted-foreground">· {audit.month}</span></span>
              <span className="flex flex-wrap gap-1">
                <Badge variant="outline" className={statusClass(audit.status)}>{statusLabel(audit.status)}</Badge>
                <Badge variant="outline" className="border-slate-200 bg-slate-50 text-slate-700">Checks {audit.answeredCount}/{audit.checkCount}</Badge>
                {audit.outstandingActionCount > 0 && (
                  <Badge variant="outline" className="border-amber-300 bg-amber-100 text-amber-900"><AlertTriangle className="mr-1 h-3 w-3" />{audit.outstandingActionCount} open action{audit.outstandingActionCount === 1 ? "" : "s"}</Badge>
                )}
              </span>
            </li>
          ))}
        </ul>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onCancel} disabled={pending}>Cancel</Button>
          <Button type="button" onClick={onConfirm} disabled={pending || audits.length === 0}>
            {pending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <ShieldCheck className="mr-2 h-4 w-4" />}
            Confirm Bulk RM Sign Off
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default function MonthlyAudits() {
  const { user } = useAuth();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [month, setMonth] = useState(thisMonth);
  const [status, setStatus] = useState("all");
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingAudit, setEditingAudit] = useState<MonthlyAuditSummary>();
  const [auditToDelete, setAuditToDelete] = useState<MonthlyAuditSummary>();
  const deleteAudit = useDeleteMonthlyAudit();
  // KLO70_BULK_RM_SIGNOFF state
  const [bulkSelectedIds, setBulkSelectedIds] = useState<Set<number>>(new Set());
  const [bulkDialogOpen, setBulkDialogOpen] = useState(false);
  const [bulkPending, setBulkPending] = useState(false);

  const params = useMemo(() => ({ month, ...(status !== "all" ? { status: status as "draft" | "in_progress" | "completed" } : {}), ...(search.trim() ? { search: search.trim() } : {}) }), [month, search, status]);
  const { data, isLoading, isError, error, refetch } = useGetMonthlyAuditOverview(params);
  const [exportingTemplate, setExportingTemplate] = useState(false);

  const { data: rosterCoverage } = useQuery<{
    month: string;
    activeClientCount: number;
    auditedCount: number;
    signedOffCount: number;
    inProgressCount: number;
    draftCount: number;
    notAuditedCount: number;
    rosterExplanation: string;
    signedOff: Array<{ key: string; clientName: string; reference: string | null; auditId: number | null; href: string }>;
    inProgress: Array<{ key: string; clientName: string; reference: string | null; auditId: number | null; auditStatus: string | null; href: string }>;
    notAudited: Array<{ key: string; clientName: string; reference: string | null; href: string }>;
    unmatchedAudits: Array<{ id: number; clientName: string; clientIdentifier: string | null; status: string }>;
  }>({
    queryKey: ["monthly-audit-roster", month],
    enabled: user?.role === "admin",
    queryFn: async () => {
      const res = await fetch(`${import.meta.env.BASE_URL}api/manager-tools/monthly-audit-roster?month=${encodeURIComponent(month)}`, {
        credentials: "include",
      });
      if (!res.ok) throw new Error("Could not load client roster coverage.");
      return res.json();
    },
  });

  function refresh() {
    queryClient.invalidateQueries({ queryKey: getGetMonthlyAuditOverviewQueryKey(params) });
    queryClient.invalidateQueries({ queryKey: ["monthly-audit-roster", month] });
  }

  function openNew() {
    setEditingAudit(undefined);
    setEditorOpen(true);
  }

  function openEdit(audit: MonthlyAuditSummary) {
    setEditingAudit(audit);
    setEditorOpen(true);
  }

  function doDelete() {
    if (!auditToDelete) return;
    deleteAudit.mutate(
      { id: auditToDelete.id },
      {
        onSuccess: () => {
          toast({ title: "Audit deleted" });
          setAuditToDelete(undefined);
          refresh();
        },
        onError: (deleteError) => toast({ title: errorMessage(deleteError), variant: "destructive" }),
      },
    );
  }

  if (user?.role !== "admin") {
    return (
      <div className="py-12"><Alert variant="destructive"><AlertTriangle className="h-4 w-4" /><AlertTitle>Manager access required</AlertTitle><AlertDescription>This section is available to managers only.</AlertDescription></Alert><Button asChild variant="outline" className="mt-4"><Link href="/">Return to dashboard</Link></Button></div>
    );
  }

  const audits = data?.audits ?? [];

  // KLO70_BULK_RM_SIGNOFF helpers (plain values, after the manager-only early return)
  const bulkUnsignedAudits = audits.filter(isUnsignedAudit);
  const bulkSelectedAudits = bulkUnsignedAudits.filter((audit) => bulkSelectedIds.has(audit.id));
  const bulkSelectedVisible = new Set(bulkSelectedAudits.map((audit) => audit.id));
  function toggleBulkSelection(id: number) {
    setBulkSelectedIds((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }
  async function confirmBulkSignoff() {
    if (bulkSelectedAudits.length === 0) return;
    setBulkPending(true);
    try {
      const response = await fetch(`${import.meta.env.BASE_URL}api/monthly-audits/bulk-signoff`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ auditIds: bulkSelectedAudits.map((audit) => audit.id) }),
      });
      const payload = (await response.json().catch(() => null)) as (BulkSignoffResult & { error?: string }) | null;
      if (!response.ok || !payload) {
        throw new Error(payload?.error || "Bulk sign-off failed. Please try again.");
      }
      const skipped = payload.results.filter((result) => result.outcome === "skipped");
      toast({
        title: `${payload.signedCount} audit${payload.signedCount === 1 ? "" : "s"} signed off${payload.signedOffByName ? " by " + payload.signedOffByName : ""}`,
        description: skipped.length > 0
          ? `Skipped ${skipped.length}: ${skipped.map((result) => (result.clientName ?? "#" + result.id) + " (" + (result.reason ?? "skipped") + ")").join("; ")}`
          : "Your RM sign-off name and time are recorded on each audit.",
        variant: payload.signedCount === 0 ? "destructive" : undefined,
      });
      setBulkDialogOpen(false);
      setBulkSelectedIds(new Set());
      refresh();
    } catch (bulkError) {
      toast({ title: errorMessage(bulkError), variant: "destructive" });
    } finally {
      setBulkPending(false);
    }
  }
  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <div className="mb-2 flex items-center gap-2 text-sm font-medium text-primary"><ClipboardCheck className="h-4 w-4" /> Manager workspace</div>
          <h1 className="text-3xl font-bold tracking-tight">Monthly audits</h1>
          <p className="mt-2 max-w-2xl text-muted-foreground">Review care logs and medication administration records for each client, then sign off a complete monthly record.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={exportingTemplate}
            onClick={async () => {
              setExportingTemplate(true);
              try {
                await downloadMonthlyAuditTemplatePdf();
                toast({ title: "Monthly audit template PDF downloaded" });
              } catch (err) {
                toast({ title: "Template PDF export failed", description: (err as Error).message, variant: "destructive" });
              } finally {
                setExportingTemplate(false);
              }
            }}
          >
            {exportingTemplate ? "Preparing PDF..." : "Audit template (PDF)"}
          </Button>
          <Button variant="outline" size="sm" asChild>
            <a href={getMonthlyAuditTemplateCsvUrl()} download>Audit template (CSV)</a>
          </Button>
          <Button onClick={openNew}><Plus className="mr-2 h-4 w-4" /> Start audit</Button>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Card><CardContent className="flex items-center gap-3 p-4"><div className="rounded-lg bg-primary/10 p-2 text-primary"><FileText className="h-5 w-5" /></div><div><p className="text-xs text-muted-foreground">Client audits</p><p className="text-2xl font-semibold">{data?.totalAudits ?? "—"}</p></div></CardContent></Card>
        <Card><CardContent className="flex items-center gap-3 p-4"><div className="rounded-lg bg-amber-100 p-2 text-amber-700"><Clock3 className="h-5 w-5" /></div><div><p className="text-xs text-muted-foreground">Drafts</p><p className="text-2xl font-semibold">{data?.draftCount ?? "—"}</p></div></CardContent></Card>
        <Card><CardContent className="flex items-center gap-3 p-4"><div className="rounded-lg bg-blue-100 p-2 text-blue-700"><ClipboardCheck className="h-5 w-5" /></div><div><p className="text-xs text-muted-foreground">In progress</p><p className="text-2xl font-semibold">{data?.inProgressCount ?? "—"}</p></div></CardContent></Card>
        <Card><CardContent className="flex items-center gap-3 p-4"><div className="rounded-lg bg-rose-100 p-2 text-rose-700"><AlertTriangle className="h-5 w-5" /></div><div><p className="text-xs text-muted-foreground">Overdue actions</p><p className="text-2xl font-semibold">{data?.overdueActionCount ?? "—"}</p></div></CardContent></Card>
      </div>

      {rosterCoverage && (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base">
              Active client roster coverage — {rosterCoverage.auditedCount} of {rosterCoverage.activeClientCount} active clients audited · {rosterCoverage.signedOffCount} of {rosterCoverage.activeClientCount} signed off
            </CardTitle>
            <CardDescription>{rosterCoverage.rosterExplanation} Read-only — no audit records are created automatically.</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4 md:grid-cols-3 text-sm">
            <div className="rounded-lg border p-3 space-y-1.5">
              <p className="font-semibold text-emerald-700">Signed off ({rosterCoverage.signedOff.length})</p>
              {rosterCoverage.signedOff.length === 0 ? (
                <p className="text-xs text-muted-foreground">None signed off yet.</p>
              ) : (
                <ul className="space-y-1 text-xs">
                  {rosterCoverage.signedOff.map((c) => (
                    <li key={c.key} className="flex items-center justify-between gap-2">
                      <span>{c.clientName}</span>
                      {c.auditId && <button type="button" className="text-primary hover:underline" onClick={() => setSelectedId(c.auditId)}>Open</button>}
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div className="rounded-lg border p-3 space-y-1.5">
              <p className="font-semibold text-blue-700">In progress / draft ({rosterCoverage.inProgress.length})</p>
              {rosterCoverage.inProgress.length === 0 ? (
                <p className="text-xs text-muted-foreground">None in progress.</p>
              ) : (
                <ul className="space-y-1 text-xs">
                  {rosterCoverage.inProgress.map((c) => (
                    <li key={c.key} className="flex items-center justify-between gap-2">
                      <span>{c.clientName} <span className="text-muted-foreground">({c.auditStatus})</span></span>
                      {c.auditId && <button type="button" className="text-primary hover:underline" onClick={() => setSelectedId(c.auditId)}>Open</button>}
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div className="rounded-lg border p-3 space-y-1.5">
              <p className="font-semibold text-amber-800">Not yet audited ({rosterCoverage.notAudited.length})</p>
              {rosterCoverage.notAudited.length === 0 ? (
                <p className="text-xs text-muted-foreground">All active clients have an audit started.</p>
              ) : (
                <ul className="space-y-1 text-xs max-h-44 overflow-y-auto">
                  {rosterCoverage.notAudited.map((c) => (
                    <li key={c.key} className="flex items-center justify-between gap-2">
                      <span>{c.clientName}</span>
                      <Link href={c.href} className="text-primary hover:underline">Profile</Link>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader className="pb-3"><CardTitle className="text-base">Monthly overview</CardTitle><CardDescription>Search and filter client audit records created for this month.</CardDescription></CardHeader>
        <CardContent>
          <div className="flex flex-col gap-3 md:flex-row md:items-center">
            <div className="relative min-w-0 flex-1"><Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" /><Input aria-label="Search clients" placeholder="Search client name or identifier" value={search} onChange={(event) => setSearch(event.target.value)} className="pl-9" /></div>
            <div className="flex gap-3"><Label htmlFor="overview-month" className="sr-only">Month</Label><Input id="overview-month" type="month" value={month} onChange={(event) => setMonth(event.target.value)} className="w-[150px]" /><Select value={status} onValueChange={setStatus}><SelectTrigger aria-label="Filter by status" className="w-[150px]"><SelectValue placeholder="All statuses" /></SelectTrigger><SelectContent><SelectItem value="all">All statuses</SelectItem><SelectItem value="draft">Draft</SelectItem><SelectItem value="in_progress">In progress</SelectItem><SelectItem value="completed">Completed</SelectItem></SelectContent></Select></div>
          </div>
        </CardContent>
      </Card>

      {/* KLO70_BULK_RM_SIGNOFF toolbar */}
      {!isLoading && !isError && bulkUnsignedAudits.length > 0 && (
        <BulkSignoffBar
          unsignedAudits={bulkUnsignedAudits}
          selectedIds={bulkSelectedVisible}
          onSelectAllUnsigned={() => setBulkSelectedIds(new Set(bulkUnsignedAudits.map((audit) => audit.id)))}
          onSelectAllReady={() => setBulkSelectedIds(new Set(bulkUnsignedAudits.filter((audit) => audit.outstandingActionCount === 0).map((audit) => audit.id)))}
          onClear={() => setBulkSelectedIds(new Set())}
          onOpenConfirm={() => setBulkDialogOpen(true)}
        />
      )}

      {isLoading && <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">{[1, 2, 3].map((item) => <Skeleton key={item} className="h-40 rounded-xl" />)}</div>}
      {isError && !isLoading && <Alert variant="destructive"><AlertTriangle className="h-4 w-4" /><AlertTitle>Could not load monthly audits</AlertTitle><AlertDescription className="flex flex-wrap items-center gap-3">{errorMessage(error)} <Button variant="outline" size="sm" onClick={() => refetch()}>Try again</Button></AlertDescription></Alert>}
      {!isLoading && !isError && audits.length === 0 && <EmptyState icon={ClipboardCheck} title="No client audits for this month" description={search ? "No client records match your search." : "Start an audit to create the first client record for this month."} action={<Button onClick={openNew}><Plus className="mr-2 h-4 w-4" /> Start audit</Button>} />}
      {!isLoading && !isError && audits.length > 0 && <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">{audits.map((audit) => <div key={audit.id} className="relative"><SummaryCard audit={audit} onOpen={() => setSelectedId(audit.id)} />{isUnsignedAudit(audit) && <label className={`absolute bottom-3 right-3 z-10 flex cursor-pointer items-center gap-1.5 rounded-md border px-2 py-1 text-xs font-medium shadow-sm ${bulkSelectedIds.has(audit.id) ? "border-primary bg-primary/10 text-primary" : "border-border bg-background text-muted-foreground"}`} onClick={(event) => event.stopPropagation()}><Checkbox checked={bulkSelectedIds.has(audit.id)} onCheckedChange={() => toggleBulkSelection(audit.id)} aria-label={`Select ${audit.clientName} ${audit.month} for bulk RM sign-off`} />Select</label>}<div className="absolute right-12 top-3 flex gap-1"><Button variant="ghost" size="icon" aria-label={`Edit ${audit.clientName}`} onClick={(event) => { event.stopPropagation(); openEdit(audit); }}><span className="sr-only">Edit</span><FileText className="h-4 w-4" /></Button><Button variant="ghost" size="icon" aria-label={`Delete ${audit.clientName}`} onClick={(event) => { event.stopPropagation(); setAuditToDelete(audit); }} className="text-muted-foreground hover:text-destructive"><Trash2 className="h-4 w-4" /></Button></div></div>)}</div>}

      {/* KLO70_BULK_RM_SIGNOFF confirmation */}
      <BulkSignoffDialog open={bulkDialogOpen} audits={bulkSelectedAudits} pending={bulkPending} onCancel={() => setBulkDialogOpen(false)} onConfirm={confirmBulkSignoff} />
      <AuditEditor audit={editingAudit} month={month} open={editorOpen} onClose={() => setEditorOpen(false)} onSaved={refresh} />
      <AuditDetail id={selectedId} open={selectedId !== null} onClose={() => setSelectedId(null)} onChanged={refresh} />
      <AlertDialog open={Boolean(auditToDelete)} onOpenChange={(value) => !value && setAuditToDelete(undefined)}>
        <AlertDialogContent><AlertDialogHeader><AlertDialogTitle>Delete this monthly audit?</AlertDialogTitle><AlertDialogDescription>{auditToDelete?.clientName} for {auditToDelete?.month} and all its checks and actions will be permanently removed.</AlertDialogDescription></AlertDialogHeader><AlertDialogFooter><AlertDialogCancel>Cancel</AlertDialogCancel><AlertDialogAction className="bg-destructive text-destructive-foreground hover:bg-destructive/90" onClick={doDelete}>{deleteAudit.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Delete audit</AlertDialogAction></AlertDialogFooter></AlertDialogContent>
      </AlertDialog>
    </div>
  );
}