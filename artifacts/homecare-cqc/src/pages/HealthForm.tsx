import { useEffect, useRef, useState } from "react";
import { Link, useParams } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@workspace/replit-auth-web";
import {
  useGetHealthForm, useSaveHealthForm, getGetHealthFormQueryKey,
  HealthAnswerResponse, type HealthAnswer, type HealthForm as HealthFormData,
} from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Skeleton } from "@/components/ui/skeleton";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import { ArrowLeft, Lock, AlertTriangle } from "lucide-react";
import { portalKey } from "./StaffPortal";
import { StatusPill, PrivacyPoints, RESPONSE_LABELS, formatDate, errorMessage, errorStatus } from "@/components/staff-portal/shared";

type Draft = Record<string, { response: HealthAnswerResponse | null; notes: string }>;
const RESPONSES = Object.values(HealthAnswerResponse);

function toDraft(form: HealthFormData): Draft {
  const d: Draft = {};
  for (const q of form.template.questions) {
    const a = form.answers.find((x) => x.questionKey === q.key);
    d[q.key] = { response: a?.response ?? null, notes: a?.notes ?? "" };
  }
  return d;
}

export default function HealthForm() {
  const { user } = useAuth();
  const params = useParams<{ id: string }>();
  return <HealthFormInner key={`${user?.id ?? ""}:${params.id}`} uid={user?.id} />;
}

function HealthFormInner({ uid }: { uid: string | undefined }) {
  const params = useParams<{ id: string }>();
  const id = Number(params.id);
  const valid = Number.isInteger(id) && id > 0;
  const qc = useQueryClient();
  const formKey = [...getGetHealthFormQueryKey(id), "user", uid ?? ""] as const;
  const { toast } = useToast();
  const { data: form, isLoading, isError, error, refetch, isFetching } = useGetHealthForm(id, { query: { enabled: valid && !!uid, queryKey: formKey, placeholderData: undefined } });
  const save = useSaveHealthForm();

  const [draft, setDraft] = useState<Draft>({});
  const [ack, setAck] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [revision, setRevision] = useState(0);
  const [stale, setStale] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [confirmSubmit, setConfirmSubmit] = useState(false);
  const initFor = useRef<number | null>(null);

  // Initialise once per form id; later refetches never overwrite local edits.
  useEffect(() => {
    if (form && initFor.current !== id) {
      initFor.current = id;
      setDraft(toDraft(form)); setAck(form.acknowledged); setRevision(form.summary.revision); setDirty(false); setStale(false);
    }
  }, [form, id]);

  const serverRevision = form?.summary.revision;
  const remoteChanged = !!form && initFor.current === id && serverRevision !== undefined && serverRevision !== revision;

  function reloadLatest() {
    if (!form) return;
    setDraft(toDraft(form)); setAck(form.acknowledged); setRevision(form.summary.revision); setDirty(false); setStale(false); setSaveError("");
  }

  async function persist(submit: boolean) {
    if (!form) return;
    setSaveError("");
    const answers: HealthAnswer[] = form.template.questions
      .filter((q) => draft[q.key]?.response)
      .map((q) => ({ questionKey: q.key, response: draft[q.key].response as HealthAnswerResponse, notes: draft[q.key].notes.trim() }));
    try {
      const next = await save.mutateAsync({ id, data: { revision, answers, acknowledged: ack, submit } });
      qc.setQueryData(formKey, next);
      void qc.invalidateQueries({ queryKey: portalKey(uid) });
      setRevision(next.summary.revision); setDirty(false); setStale(false);
      if (submit) { setDraft(toDraft(next)); setConfirmSubmit(false); }
      toast({ title: submit ? "Form submitted" : "Draft saved", description: submit ? "Your manager can now read it. Submitting is not the same as review." : "Only you can see this draft." });
    } catch (e) {
      const s = errorStatus(e);
      if (s === 409) { setStale(true); void refetch(); }
      setSaveError(s === 409 ? "This form changed elsewhere. Your text is kept below." : s === 403 ? "You can no longer edit this form." : errorMessage(e, "Could not save. Your answers are kept — try again."));
      setConfirmSubmit(false);
      if (s === 403) void refetch();
    }
  }

  if (!valid) return <Notice title="Form not found" />;
  if (isLoading) return <div className="space-y-4 max-w-3xl" role="status" aria-label="Loading form"><Skeleton className="h-8 w-64" /><Skeleton className="h-28 w-full" />{[0, 1, 2].map((i) => <Skeleton key={i} className="h-32 w-full" />)}</div>;
  if (isError || !form) {
    const s = errorStatus(error);
    if (s === 403 || s === 401) return <Notice title="You don't have access to this form" body="Health forms are private to their owner. Managers can read them only after submission." />;
    if (s === 404) return <Notice title="Form not found" body="It may have been removed or the round cancelled." />;
    return <Notice title="Unable to load this form" retry={() => void refetch()} busy={isFetching} />;
  }

  const editable = form.canEdit;
  const answered = form.template.questions.filter((q) => draft[q.key]?.response).length;
  const total = form.template.questions.length;
  const complete = answered === total && ack;

  return <div className="max-w-3xl space-y-6 pb-24">
    <Link href="/staff-portal" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground" data-testid="link-back-portal"><ArrowLeft className="w-4 h-4" />Staff portal</Link>
    <header className="space-y-2">
      <div className="flex flex-wrap items-center gap-3"><h1 className="text-2xl font-bold">{form.summary.title}</h1><StatusPill status={form.summary.status} testId="status-form" /></div>
      <p className="text-sm text-muted-foreground">{form.summary.isOwner ? "Your form" : form.summary.staffName} · Due {formatDate(form.summary.dueDate)}{form.summary.submittedAt ? ` · Submitted ${formatDate(form.summary.submittedAt)}` : ""}</p>
      {form.instructions && <p className="text-sm rounded-md bg-muted/40 p-3 whitespace-pre-wrap">{form.instructions}</p>}
    </header>

    {!form.summary.isOwner && <div className="flex gap-2 rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900"><Lock className="w-4 h-4 mt-0.5 shrink-0" />Read only. Submitted by the staff member — this has not been verified. Managers cannot edit another person's form.</div>}
    {form.summary.status === "cancelled" && <div className="rounded-md border bg-muted p-3 text-sm">This round was cancelled. The form can no longer be changed.</div>}
    {(stale || (dirty && remoteChanged)) && <div role="alert" className="flex flex-wrap items-center gap-3 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
      <AlertTriangle className="w-4 h-4" /><span className="flex-1">A newer version was saved (maybe in another tab). Saving now would be rejected. Copy anything you need, then load the latest version.</span>
      <Button size="sm" variant="outline" onClick={reloadLatest} data-testid="button-load-latest">Load latest</Button>
    </div>}

    {editable && <PrivacyPoints notice={form.template.privacyNotice} />}

    {!form.canReadAnswers ? <div className="rounded-lg border bg-card p-6 text-sm text-muted-foreground flex gap-2"><Lock className="w-4 h-4 mt-0.5" />Answers are private until the owner submits.</div> :
      <ol className="space-y-4">
        {form.template.questions.map((q, i) => {
          const a = draft[q.key] ?? { response: null, notes: "" };
          return <li key={q.key} className="rounded-lg border bg-card p-5 space-y-3" data-testid={`card-question-${q.key}`}>
            <p className="font-medium"><span className="text-muted-foreground mr-2">{i + 1}.</span>{q.prompt}</p>
            {editable ? <>
              <div role="radiogroup" aria-label={q.prompt} className="flex flex-wrap gap-2">
                {RESPONSES.map((r) => <button key={r} type="button" role="radio" aria-checked={a.response === r} data-testid={`radio-${q.key}-${r}`}
                  onClick={() => { setDraft((d) => ({ ...d, [q.key]: { ...a, response: r } })); setDirty(true); }}
                  className={cn("rounded-full border px-3 py-1.5 text-sm transition-colors", a.response === r ? "border-primary bg-primary text-primary-foreground" : "hover:bg-muted")}>{RESPONSE_LABELS[r]}</button>)}
              </div>
              <Textarea rows={2} maxLength={2000} placeholder="Optional notes" value={a.notes} aria-label={`Notes for question ${i + 1}`} data-testid={`input-notes-${q.key}`}
                onChange={(e) => { const v = e.target.value; setDraft((d) => ({ ...d, [q.key]: { ...a, notes: v } })); setDirty(true); }} />
            </> : <div className="text-sm space-y-1">
              <p data-testid={`text-response-${q.key}`}>{a.response ? RESPONSE_LABELS[a.response] : <span className="text-muted-foreground">No answer</span>}</p>
              {a.notes && <p className="text-muted-foreground whitespace-pre-wrap">{a.notes}</p>}
            </div>}
          </li>;
        })}
      </ol>}

    {editable && <>
      <label className="flex gap-2 items-start text-sm rounded-lg border bg-card p-4">
        <Checkbox checked={ack} onCheckedChange={(v) => { setAck(v === true); setDirty(true); }} data-testid="checkbox-acknowledge" />
        <span>I understand my manager will read these answers after I submit, that this is not a fitness-to-work assessment, and that it is not monitored urgently.</span>
      </label>
      <div className="sticky bottom-0 -mx-4 px-4 py-3 bg-background/95 backdrop-blur border-t flex flex-wrap items-center gap-3">
        <span className="text-xs text-muted-foreground flex-1" data-testid="text-progress">{answered} of {total} answered{dirty ? " · Unsaved changes" : ""}</span>
        {saveError && <span role="alert" className="text-xs text-destructive w-full sm:w-auto">{saveError}</span>}
        <Button variant="outline" onClick={() => void persist(false)} disabled={save.isPending || !dirty || stale} data-testid="button-save-draft">{save.isPending ? "Saving…" : "Save draft"}</Button>
        <Button onClick={() => setConfirmSubmit(true)} disabled={save.isPending || !complete || stale} data-testid="button-submit-form">Submit</Button>
      </div>
    </>}

    <AlertDialog open={confirmSubmit} onOpenChange={(o) => { if (!save.isPending) setConfirmSubmit(o); }}>
      <AlertDialogContent>
        <AlertDialogHeader><AlertDialogTitle>Submit your form?</AlertDialogTitle>
          <AlertDialogDescription>Once submitted, any manager can read your answers and you can no longer edit them. Submitting does not mean anything has been verified.</AlertDialogDescription></AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={save.isPending}>Keep editing</AlertDialogCancel>
          <AlertDialogAction onClick={(e) => { e.preventDefault(); void persist(true); }} disabled={save.isPending} data-testid="button-confirm-submit">{save.isPending ? "Submitting…" : "Submit"}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  </div>;
}

function Notice({ title, body, retry, busy }: { title: string; body?: string; retry?: () => void; busy?: boolean }) {
  return <div className="max-w-xl rounded-lg border bg-card p-6 space-y-3">
    <p role="alert" className="font-medium">{title}</p>
    {body && <p className="text-sm text-muted-foreground">{body}</p>}
    <div className="flex gap-2">
      {retry && <Button variant="outline" onClick={retry} disabled={busy} data-testid="button-retry-form">Try again</Button>}
      <Button asChild variant="ghost"><Link href="/staff-portal">Back to staff portal</Link></Button>
    </div>
  </div>;
}
