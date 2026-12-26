import { useEffect, useRef, useState } from "react";
import { Link, useLocation, useParams } from "wouter";
import { useFieldArray, useForm } from "react-hook-form";
import { NarrativeAssist } from "@/components/NarrativeAssist";
import { useQueryClient } from "@tanstack/react-query";
import {
  getGetVisitSpotCheckQueryKey, getListVisitSpotChecksQueryKey,
  useListVisitSpotChecks, useGetVisitSpotCheck, useCreateVisitSpotCheck,
  useUpdateVisitSpotCheck, useDeleteVisitSpotCheck, useSubmitVisitSpotCheck,
  useReviewVisitSpotCheck, useCreateVisitSpotCheckAction, useUpdateVisitSpotCheckAction,
  useDeleteVisitSpotCheckAction, useSetVisitMentor,
  getVisitSpotCheckMonthlySummary, useCreateVisitSpotCheckMonthlyAssessment,
} from "@workspace/api-client-react";
import type { VisitSpotCheck, VisitSpotCheckInput, VisitSpotCheckObservation, VisitSpotCheckActionInput, VisitTrainingNeed, VisitSpotCheckMonthlySummary, CreateVisitSpotCheckMonthlyAssessment200 } from "@workspace/api-client-react";
import { useAuth } from "@workspace/replit-auth-web";
import { Form } from "@/components/ui/form";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { AlertTriangle, ArrowLeft, ClipboardPenLine, Plus, Trash2 } from "lucide-react";

const OBSERVATIONS = [
  { key: "infection_prevention", group: "Safe", title: "Infection prevention", question: "Did the carer clean their hands, use appropriate PPE and dispose of waste safely?", hint: "Observe hand hygiene, PPE and safe disposal." },
  { key: "moving_handling", group: "Safe", title: "Moving & handling", question: "Did the carer follow the moving and handling plan and use equipment and techniques safely?", hint: "Consider the care plan, equipment and safe techniques." },
  { key: "medications", group: "Safe", title: "Medications (where applicable)", question: "Where medicines were involved, did the carer complete the required checks, administration and recording safely?", hint: "Mark not applicable if no medicines were involved in this visit." },
  { key: "safe_practice", group: "Safe", title: "Safe · key question theme", question: "Did the carer recognise risks, follow the safety plan and know when and how to escalate concerns?", hint: "Internal visit learning prompt, not a CQC rating." },
  { key: "care_records", group: "Effective", title: "Care records", question: "Did the carer complete an accurate, timely record of the care provided during this visit?", hint: "Consider whether the record reflects what actually happened." },
  { key: "effective_practice", group: "Effective", title: "Effective · key question theme", question: "Was the care delivered in line with assessed needs, the carer's skills and the person's desired outcomes?", hint: "Internal visit learning prompt, not a CQC rating." },
  { key: "consent_dignity", group: "Caring", title: "Consent & dignity", question: "Did the carer seek consent, offer choice and protect the person's dignity and privacy?", hint: "Observe respectful communication and the person's choices." },
  { key: "caring_practice", group: "Caring", title: "Caring · key question theme", question: "Did the carer listen to the person, promote independence and respect their individual preferences?", hint: "Internal visit learning prompt, not a CQC rating." },
  { key: "feedback_followup", group: "Responsive", title: "Feedback & follow-up", question: "Did the carer invite and respond to feedback, and identify any follow-up needed after this visit?", hint: "Include the person's and carer's feedback where available." },
  { key: "responsive_practice", group: "Responsive", title: "Responsive · key question theme", question: "Did the carer adapt the visit to changing needs, concerns and the person's communication preferences?", hint: "Internal visit learning prompt, not a CQC rating." },
  { key: "well_led_practice", group: "Well-led", title: "Well-led · key question theme", question: "Did the carer understand and follow recording, learning and escalation processes?", hint: "Internal visit learning prompt, not a CQC rating." },
] as const;
const OBSERVATION_GROUPS = ["Safe", "Effective", "Caring", "Responsive", "Well-led"] as const;
const TRAINING_SUBJECTS = [
  ["medication", "Medication"], ["moving_handling", "Moving & handling"], ["safeguarding", "Safeguarding"],
  ["infection_control", "Infection control"], ["dementia", "Dementia"], ["communication", "Communication"],
  ["documentation", "Documentation"], ["nutrition_hydration", "Nutrition & hydration"], ["other", "Other"],
] as const;
const STATUSES = [
  { value: "pending", title: "Pending" },
  { value: "meets_standard", title: "Meets standard" },
  { value: "concern", title: "Concern" },
  { value: "not_observed", title: "Not observed" },
  { value: "not_applicable", title: "Not applicable" },
] as const;
type CheckForm = {
  staffObserved: string; clientIdentifier: string; visitDate: string; visitTime: string;
  purpose: string; consentResponse: "pending" | "yes" | "no" | "unable";
  consentNotes: string; strengths: string; feedback: string;
  trainingAssessment: "pending" | "none" | "identified"; trainingNeeds: VisitTrainingNeed[];
  observations: VisitSpotCheckObservation[];
};
const defaults = (check?: VisitSpotCheck): CheckForm => ({
  staffObserved: check?.staffObserved ?? "", clientIdentifier: check?.clientIdentifier ?? "",
  visitDate: check?.visitDate ?? "", visitTime: check?.visitTime ?? "", purpose: check?.purpose ?? "",
  consentResponse: check?.consentResponse ?? "pending", consentNotes: check?.consentNotes ?? "",
  strengths: check?.strengths ?? "", feedback: check?.feedback ?? "",
  trainingAssessment: check?.trainingAssessment ?? "pending", trainingNeeds: check?.trainingNeeds ?? [],
  observations: OBSERVATIONS.map(({ key }) => check?.observations.find((observation) => observation.key === key) ??
    { key, status: "pending", notes: "" }),
});
const errText = (error: unknown) => {
  if (error && typeof error === "object" && "data" in error) {
    const data = error.data as { error?: string };
    if (data?.error) return data.error;
  }
  return error instanceof Error ? error.message : "Something went wrong. Try again.";
};
const checkPayload = (form: CheckForm): VisitSpotCheckInput => ({
  staffObserved: form.staffObserved.trim() || null,
  clientIdentifier: form.clientIdentifier.trim() || null,
  visitDate: form.visitDate || null,
  visitTime: form.visitTime || null,
  purpose: form.purpose.trim() || null,
  consentResponse: form.consentResponse,
  consentNotes: form.consentNotes.trim() || null,
  strengths: form.strengths.trim() || null,
  feedback: form.feedback.trim() || null,
  trainingAssessment: form.trainingAssessment,
  trainingNeeds: form.trainingNeeds.map((need) => ({
    ...need, carerRequest: need.carerRequest.trim(), mentorRecommendation: need.mentorRecommendation.trim(),
    actionRequired: need.actionRequired.trim(),
  })),
  observations: form.observations.map((item) => ({ ...item, notes: item.notes.trim() })),
});
function unansweredItems(values: CheckForm): string[] {
  return [
    ...(!values.visitDate ? ["Visit date"] : []),
    ...(!values.visitTime ? ["Visit time"] : []),
    ...(!values.staffObserved.trim() ? ["Staff observed"] : []),
    ...(!values.clientIdentifier.trim() ? ["Client reference"] : []),
    ...(!values.purpose.trim() ? ["Purpose of observation"] : []),
    ...(values.consentResponse === "pending" ? ["Client consent response"] : []),
    ...(!values.strengths.trim() ? ["What went well"] : []),
    ...(!values.feedback.trim() ? ["Feedback and follow-up"] : []),
    ...(values.trainingAssessment === "pending" ? ["Training needs assessment"] : []),
    ...OBSERVATIONS.filter((observation) =>
      values.observations.find((item) => item.key === observation.key)?.status === "pending"
    ).map((observation) => `${observation.title}: pending`),
  ];
}
function statusLabel(status: string) {
  return status === "draft" ? "Draft" : status === "submitted" ? "Awaiting review" : status === "reviewed" ? "Reviewed" :
    STATUSES.find((item) => item.value === status)?.title ?? status;
}
function currentVisitDate() {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/London", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(new Date());
  const value = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  return `${value("year")}-${value("month")}-${value("day")}`;
}

function MonthlySpotCheckReview() {
  const [month, setMonth] = useState(() => currentVisitDate().slice(0, 7));
  const [summary, setSummary] = useState<VisitSpotCheckMonthlySummary | null>(null);
  const [report, setReport] = useState<CreateVisitSpotCheckMonthlyAssessment200 | null>(null);
  const [generatedAt, setGeneratedAt] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const assessment = useCreateVisitSpotCheckMonthlyAssessment();
  const loadSummary = async () => {
    setLoading(true); setError(""); setSummary(null); setReport(null);
    try { setSummary(await getVisitSpotCheckMonthlySummary({ month })); }
    catch (e) { setError(errText(e)); }
    finally { setLoading(false); }
  };
  const generate = async () => {
    setError(""); setReport(null);
    try {
      const next = await assessment.mutateAsync({ data: { month } });
      setSummary(next.summary); setReport(next); setGeneratedAt(new Date().toLocaleString());
    } catch (e) { setError(errText(e)); }
  };
  const download = () => {
    if (!summary) return;
    const blob = new Blob([JSON.stringify(summary, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url; link.download = `visit-spot-checks-${summary.month}-ai-safe.json`;
    document.body.appendChild(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  return <Card data-testid="monthly-spot-check-review">
    <CardHeader><CardTitle>Monthly structured summary & AI draft review</CardTitle></CardHeader>
    <CardContent className="space-y-4">
      <p className="text-sm text-muted-foreground">Manager only · Select the UTC <strong>submission month</strong> (not visit month). Includes submitted and reviewed checks; drafts are excluded. The JSON export and AI request contain only fixed-category aggregate counts: observation results, training subjects and action status. Names, identifiers, IDs and <strong>all narrative/free text</strong> are excluded. This cannot assess individual care correctness.</p>
      <p className="text-sm font-medium text-amber-800">AI output is an ephemeral draft, not an official CQC rating or compliance finding. A manager must check the source records, verify every claim and follow local escalation processes.</p>
      <div className="flex flex-wrap items-end gap-2">
        <div className="space-y-1"><Label htmlFor="spot-check-month">Submission month (UTC)</Label>
          <Input id="spot-check-month" type="month" min="2000-01" value={month} onChange={(e) => {
            setMonth(e.target.value); setSummary(null); setReport(null); setError("");
          }} /></div>
        <Button type="button" variant="outline" disabled={loading || assessment.isPending || !month} onClick={() => void loadSummary()}>View monthly counts</Button>
        <Button type="button" variant="outline" disabled={!summary || !summary.checks.total || loading} onClick={download}>Download AI-safe JSON</Button>
        <Button type="button" disabled={!summary?.checks.total || assessment.isPending || loading}
          onClick={() => void generate()}>{assessment.isPending ? "Generating…" : "Generate AI draft review"}</Button>
      </div>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {summary && <div className="space-y-3 rounded-md border p-4 text-sm">
        <p className="font-medium">{summary.month}: {summary.checks.total} checks · {summary.checks.submitted} awaiting review · {summary.checks.reviewed} reviewed</p>
        {!summary.checks.total ? <p>No submitted or reviewed checks in this month. There is nothing to export or assess.</p> :
          <><p>Actions: {summary.actions.open} open · {summary.actions.completed} completed</p>
            <div><h3 className="font-medium">Observation results by fixed area</h3>
              <ul className="mt-1 space-y-1">{summary.observations.map((item) => <li key={item.key}>
                {OBSERVATIONS.find((o) => o.key === item.key)?.title ?? item.key}: {item.meets_standard} meets standard, {item.concern} concerns, {item.not_observed} not observed, {item.not_applicable} not applicable, {summary.checks.total - item.meets_standard - item.concern - item.not_observed - item.not_applicable} pending
              </li>)}</ul>
            </div>
            <div><h3 className="font-medium">Training subjects</h3>
              <p>{summary.trainingSubjects.filter((item) => item.count > 0).map((item) =>
                `${TRAINING_SUBJECTS.find(([key]) => key === item.subject)?.[1] ?? item.subject}: ${item.count}`).join(" · ") || "None recorded"}</p>
            </div></>}
      </div>}
      {report && <div className="space-y-3 rounded-md border border-amber-300 bg-amber-50 p-4 text-sm">
        <p className="font-semibold">AI draft self-assessment & feedback · generated {generatedAt}</p>
        <p>This report is held in this page only; it is not saved. It is a snapshot and may be stale if checks or actions change. Regenerate after changes. Human review required; no official CQC rating.</p>
        <p>{report.assessment.overview}</p>
        {([
          ["Strengths", report.assessment.strengths],
          ["Recurring KLOE / check concerns", report.assessment.recurringConcerns],
          ["Training needs", report.assessment.trainingNeeds],
          ["Recommended actions for manager review", report.assessment.recommendedActions],
        ] as const).map(([heading, items]) => <section key={heading}>
          <h3 className="font-semibold">{heading}</h3>
          {items.length ? <ul className="list-disc pl-5">{items.map((item, index) => <li key={index}>{item}</li>)}</ul> :
            <p>No supported findings from the available structured counts.</p>}
        </section>)}
      </div>}
    </CardContent>
  </Card>;
}

export default function VisitSpotChecks() {
  const params = useParams<{ id: string }>();
  const id = Number(params.id);
  const { user } = useAuth();
  if (user?.role !== "admin" && !user?.isVisitMentor) return <p role="alert" className="p-6 text-destructive">Access denied. Visit Spot Checks are available only to designated mentors and managers.</p>;
  return Number.isInteger(id) && id > 0 ? <CheckDetail id={id} /> : <CheckList />;
}

function CheckList() {
  const [, setLocation] = useLocation();
  const { user, refetch } = useAuth();
  const canCreate = !!user?.isVisitMentor;
  const list = useListVisitSpotChecks({ query: {
    queryKey: [...getListVisitSpotChecksQueryKey(), user?.id ?? "anonymous"],
    enabled: !!user?.id, refetchOnMount: "always", staleTime: 0, refetchInterval: 30000,
  } });
  const create = useCreateVisitSpotCheck();
  const setVisitMentor = useSetVisitMentor();
  const [error, setError] = useState("");
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [startAfterDesignation, setStartAfterDesignation] = useState(false);
  const start = async () => {
    setError("");
    try {
      const check = await create.mutateAsync({ data: {} });
      setLocation(`/visit-spot-checks/${check.id}`);
    } catch (e) { setError(errText(e)); }
  };
  useEffect(() => {
    if (startAfterDesignation && user?.isVisitMentor) {
      setStartAfterDesignation(false);
      void start();
    }
  }, [startAfterDesignation, user?.isVisitMentor]);
  const confirmDesignation = async () => {
    if (!user?.id) { setError("Your user profile is unavailable. Please sign in again."); return; }
    setError("");
    try {
      await setVisitMentor.mutateAsync({ id: user.id, data: { isVisitMentor: true } });
      setConfirmOpen(false);
      setStartAfterDesignation(true);
      refetch();
    } catch (e) { setError(errText(e)); }
  };
  const busy = create.isPending || setVisitMentor.isPending || startAfterDesignation;
  const startButton = (testId?: string) => <Button data-testid={testId} disabled={busy}
    onClick={() => canCreate ? void start() : setConfirmOpen(true)}>
    <Plus className="mr-2 size-4" /> {busy ? "Starting…" : "Start spot check"}
  </Button>;
  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold"><ClipboardPenLine className="size-6" /> Visit Spot Checks</h1>
          <p className="mt-1 text-sm text-muted-foreground">Mentors record observations from care visits; managers review and track actions.</p>
        </div>
        {!!list.data?.length && startButton("button-new-visit-check")}
      </header>
      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Enable your own visit mentor access?</AlertDialogTitle>
            <AlertDialogDescription>Managers can review checks without mentor access. To record a spot check yourself, you must be designated as a visit mentor. This changes only your own mentor designation; it does not assign access to anyone else.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={setVisitMentor.isPending}>Cancel</AlertDialogCancel>
            <AlertDialogAction disabled={setVisitMentor.isPending} onClick={(event) => { event.preventDefault(); void confirmDesignation(); }}>
              {setVisitMentor.isPending ? "Enabling…" : "Enable my mentor access and start a spot check"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      {user?.role === "admin" && <MonthlySpotCheckReview />}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {(!canCreate || (!list.isLoading && !list.data?.length)) && <Card>
        <CardHeader><CardTitle>{!list.data?.length ? "No visit spot checks yet" : "Start recording visits"}</CardTitle></CardHeader>
        <CardContent className="space-y-5">
          <p className="text-sm text-muted-foreground">A designated mentor records what they observed during a care visit, saves a draft and submits it for manager review at any point. Unanswered questions stay pending; actions are optional. Saving does not notify anyone about urgent concerns; follow local escalation procedures.</p>
          {!canCreate && <p className="text-sm">You can review checks as a manager. To create one yourself, explicitly enable your own mentor access below. To designate someone else, use <Link href="/staff-management" className="font-medium text-primary underline underline-offset-2">Staff Management</Link>.</p>}
          <div>
            <h2 className="font-semibold">Questionnaire preview</h2>
            <p className="text-sm text-muted-foreground">The new form also asks for visit details, consent, results and explanations, strengths, feedback and any accountable actions.</p>
          </div>
          {OBSERVATION_GROUPS.map((group) => <section key={group} className="rounded-lg border p-4">
            <h3 className="font-semibold">{group}</h3>
            <ul className="mt-2 list-disc space-y-2 pl-5 text-sm">
              {OBSERVATIONS.filter((item) => item.group === group).map((item) => <li key={item.key}>{item.question}</li>)}
            </ul>
          </section>)}
          <section className="rounded-lg border p-4 text-sm">
            <h3 className="font-semibold">Training & development</h3>
            <ul className="mt-2 list-disc space-y-2 pl-5">
              <li>Ask the carer: What additional training or support do you feel you need?</li>
              <li>Mentor: What additional training needs have you identified from this visit?</li>
            </ul>
          </section>
          {startButton(!list.data?.length ? "button-new-visit-check" : undefined)}
        </CardContent>
      </Card>}
      {list.isLoading ? <p>Loading visit spot checks…</p> : list.isError ?
        <p role="alert" className="text-destructive">{errText(list.error)}</p> :
        !list.data?.length ? null :
        <div className="grid gap-3">
          {list.data.map((check) => <Link key={check.id} href={`/visit-spot-checks/${check.id}`}
            data-testid={`link-visit-check-${check.id}`} className="rounded-xl border bg-card p-4 hover:border-primary/60 hover:shadow-sm">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div><p className="font-semibold">{check.clientIdentifier || `New draft #${check.id}`}</p>
                <p className="mt-1 text-sm text-muted-foreground">Visit: {check.visitDate || "Not set"} · Observed: {check.staffObserved || "Not set"}</p>
                <p className="text-xs text-muted-foreground">Mentor: {check.mentorName}</p></div>
              <Badge variant={check.status === "draft" ? "secondary" : "outline"}>{statusLabel(check.status)}</Badge>
            </div>
            {check.observations.some((item) => item.status === "concern") && <p className="mt-2 text-sm font-medium text-amber-800">Concern recorded — follow local escalation procedure for immediate safety issues.</p>}
          </Link>)}
        </div>}
    </div>
  );
}

function CheckDetail({ id }: { id: number }) {
  const { user } = useAuth();
  const [, setLocation] = useLocation();
  const queryClient = useQueryClient();
  const query = useGetVisitSpotCheck(id, { query: {
    queryKey: [...getGetVisitSpotCheckQueryKey(id), user?.id ?? "anonymous"],
    enabled: !!user?.id, refetchOnMount: "always", staleTime: 0,
  } });
  const update = useUpdateVisitSpotCheck();
  const remove = useDeleteVisitSpotCheck();
  const submit = useSubmitVisitSpotCheck();
  const review = useReviewVisitSpotCheck();
  const addAction = useCreateVisitSpotCheckAction();
  const updateAction = useUpdateVisitSpotCheckAction();
  const deleteAction = useDeleteVisitSpotCheckAction();
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [actionKey, setActionKey] = useState<VisitSpotCheckActionInput["observationKey"]>(null);
  const [actionTitle, setActionTitle] = useState("");
  const [preparedTrainingTitle, setPreparedTrainingTitle] = useState<string | null>(null);
  const [actionOwner, setActionOwner] = useState("");
  const [actionDue, setActionDue] = useState("");
  const [reviewNote, setReviewNote] = useState("");
  const form = useForm<CheckForm>({ defaultValues: defaults() });
  const needs = useFieldArray({ control: form.control, name: "trainingNeeds" });
  const trainingNeeds = form.watch("trainingNeeds");
  const values = form.watch();
  const check = query.data;
  const hydratedKey = useRef<string | null>(null);
  // Refetches (including the one after a save) must not replace in-progress edits with an older cached draft.
  useEffect(() => {
    const key = check && user?.id ? `${user.id}:${check.id}` : null;
    if (check && key && hydratedKey.current !== key) {
      hydratedKey.current = key;
      form.reset(defaults(check));
      setReviewNote(check.reviewNotes ?? "");
    }
  }, [check, user?.id, form.reset]);
  const detailKey = [...getGetVisitSpotCheckQueryKey(id), user?.id ?? "anonymous"];
  const acceptSaved = (saved: VisitSpotCheck, sent: VisitSpotCheckInput) => {
    queryClient.setQueryData(detailKey, saved);
    // If typing continued while the request was in flight, leave those newer edits untouched.
    if (JSON.stringify(checkPayload(form.getValues())) === JSON.stringify(sent)) form.reset(defaults(saved));
  };
  const editable = check?.status === "draft" && check.mentorId === user?.id && !!user?.isVisitMentor;
  const manager = user?.role === "admin";
  const actionEditable = editable || (manager && check?.status !== "draft");
  const refresh = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: getGetVisitSpotCheckQueryKey(id) }),
      queryClient.invalidateQueries({ queryKey: getListVisitSpotChecksQueryKey() }),
    ]);
  };
  const run = async (operation: () => Promise<unknown>, success: string) => {
    setError(""); setMessage("");
    try { await operation(); await refresh(); setMessage(success); } catch (e) { setError(errText(e)); }
  };
  const saveDraft = async (formValues: CheckForm) => {
    const sent = checkPayload(formValues);
    const saved = await update.mutateAsync({ id, data: sent });
    acceptSaved(saved, sent);
    return saved;
  };
  const saveAndSubmit = async () => {
    setError(""); setMessage("");
    let saved: VisitSpotCheck;
    try {
      saved = await saveDraft(form.getValues());
    } catch (e) { setError(`Draft not saved: ${errText(e)}`); return; }
    if (JSON.stringify(checkPayload(form.getValues())) !== JSON.stringify(checkPayload(defaults(saved)))) {
      setError("Draft saved, but you made further changes while it was saving. Save & submit again to include them.");
      await refresh();
      return;
    }
    try {
      const submitted = await submit.mutateAsync({ id });
      queryClient.setQueryData(detailKey, submitted);
      await refresh();
      setMessage("Check submitted for manager review. Unanswered items remain pending, not compliant.");
    } catch (e) {
      setError(`Draft saved, but not submitted: ${errText(e)}`);
      await refresh();
    }
  };
  if (query.isLoading) return <p className="p-6">Loading spot check…</p>;
  if (!check || query.isError) return <p role="alert" className="p-6 text-destructive">{errText(query.error ?? "Spot check not found.")}</p>;
  return <div className="mx-auto max-w-4xl space-y-6 pb-16">
    <Link href="/visit-spot-checks" className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="size-4" /> All spot checks</Link>
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div><h1 className="text-2xl font-bold">Visit Spot Check #{check.id}</h1>
        <p className="text-sm text-muted-foreground">Mentor: {check.mentorName} · Created {new Date(check.createdAt).toLocaleDateString()}</p>
        {check.submittedAt && <p className="text-sm text-muted-foreground">Submitted {new Date(check.submittedAt).toLocaleString()}</p>}
        {check.reviewedAt && <p className="text-sm text-muted-foreground">Reviewed by {check.reviewedByName} · {new Date(check.reviewedAt).toLocaleString()}</p>}
      </div><Badge variant="outline">{statusLabel(check.status)}</Badge>
    </header>
    <Alert className="border-amber-300 bg-amber-50 text-amber-950">
      <AlertTriangle className="size-4" /><AlertTitle>Immediate safety concerns</AlertTitle>
      <AlertDescription>Follow your local escalation, safeguarding and emergency procedures straight away. Saving this form does not notify anyone.</AlertDescription>
    </Alert>
    {message && <p role="status" className="rounded-md bg-emerald-50 p-3 text-sm text-emerald-800">{message}</p>}
    <Form {...form}>
      <form className="space-y-5" noValidate onSubmit={form.handleSubmit((formValues) => run(
        () => saveDraft(formValues), "Draft saved."))}>
        <Card><CardHeader><CardTitle>Visit details</CardTitle></CardHeader><CardContent className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1"><Label htmlFor="visit-date">Visit date</Label><Input id="visit-date" data-testid="input-visit-date" type="date" max={currentVisitDate()} disabled={!editable} {...form.register("visitDate")} /></div>
          <div className="space-y-1"><Label htmlFor="visit-time">Visit time</Label><Input id="visit-time" data-testid="input-visit-time" type="time" disabled={!editable} {...form.register("visitTime")} /></div>
          <div className="space-y-1"><Label htmlFor="staff-observed">Staff observed (name or ID)</Label><Input id="staff-observed" data-testid="input-staff-observed" maxLength={200} disabled={!editable} {...form.register("staffObserved")} /></div>
          <div className="space-y-1"><Label htmlFor="client-ref">Client reference (minimum PII)</Label><Input id="client-ref" data-testid="input-client-ref" placeholder="Use a care record identifier, not a full name" maxLength={100} disabled={!editable} {...form.register("clientIdentifier")} /></div>
          <div className="space-y-1 sm:col-span-2"><Label htmlFor="purpose">Purpose of observation</Label><Input id="purpose" data-testid="input-visit-purpose" maxLength={500} disabled={!editable} {...form.register("purpose")} /></div>
          <div className="space-y-1 sm:col-span-2"><Label htmlFor="consent-response">Client consent response</Label>
            <select id="consent-response" data-testid="select-consent-response" disabled={!editable} {...form.register("consentResponse")} className="flex h-10 w-full rounded-md border bg-background px-3 text-sm">
              <option value="pending">Pending — not recorded</option><option value="yes">Yes</option><option value="no">No</option><option value="unable">Unable to respond</option>
            </select></div>
          <div className="space-y-1 sm:col-span-2"><Label htmlFor="consent-notes">Consent context / reason if not obtained</Label><Textarea id="consent-notes" data-testid="input-consent-notes" maxLength={2000} disabled={!editable} {...form.register("consentNotes")} /><NarrativeAssist label="Consent context / reason if not obtained" value={values.consentNotes ?? ""} onApply={text => form.setValue("consentNotes", text, { shouldDirty: true })} maxLength={2000} disabled={!editable} /></div>
        </CardContent></Card>
        <div className="space-y-3"><h2 className="text-lg font-semibold">Visit questions</h2>
          <p className="text-sm text-muted-foreground">Record what you observed where relevant. Pending is not a pass; not applicable stays distinct from meets standard. Explanations and accountable actions can be added where appropriate, but are not required to submit. Follow local escalation procedures for concerns. These questions are internal visit learning prompts, not an official CQC rating or compliance decision.</p>
          {OBSERVATIONS.map((item, index) => <Card key={item.key}><CardContent className="space-y-3 pt-5">
            {(index === 0 || OBSERVATIONS[index - 1].group !== item.group) && <p className="text-xs font-semibold uppercase tracking-wide text-primary">{item.group}</p>}
            <div><h3 className="font-semibold">{item.question}</h3><p className="text-sm text-muted-foreground">{item.title} · {item.hint}</p></div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1"><Label htmlFor={`status-${item.key}`}>Result</Label>
                <select id={`status-${item.key}`} data-testid={`select-result-${item.key}`} className="flex h-10 w-full rounded-md border bg-background px-3 text-sm"
                  disabled={!editable} {...form.register(`observations.${index}.status`)}>
                  {STATUSES.map((s) => <option key={s.value} value={s.value}>{s.title}</option>)}
                </select></div>
              <div className="space-y-1"><Label htmlFor={`notes-${item.key}`}>Observation / explanation</Label>
                <Textarea id={`notes-${item.key}`} data-testid={`input-notes-${item.key}`} maxLength={2000} disabled={!editable}
                  {...form.register(`observations.${index}.notes`)} />
                <NarrativeAssist label={`${item.question}: Observation / explanation`} value={values.observations?.[index]?.notes ?? ""} onApply={text => form.setValue(`observations.${index}.notes`, text, { shouldDirty: true })} maxLength={2000} disabled={!editable} /></div>
            </div>
          </CardContent></Card>)}
        </div>
        <Card><CardHeader><CardTitle>Training & development needs</CardTitle></CardHeader><CardContent className="space-y-4">
          <p className="text-sm">Ask the carer what additional training or support they feel they need. As the mentor, consider what training you identified from the visit. Record both perspectives in each training need below.</p>
          <div className="space-y-1"><Label htmlFor="training-assessment">Were training needs identified?</Label>
            <select id="training-assessment" data-testid="select-training-assessment" disabled={!editable}
              {...form.register("trainingAssessment")} className="flex h-10 w-full rounded-md border bg-background px-3 text-sm">
              <option value="pending">Pending — not yet assessed</option><option value="none">No training needs identified</option>
              <option value="identified">Yes — record each need below</option>
            </select></div>
          {needs.fields.map((need, index) => <div key={need.id} className="space-y-3 rounded-lg border p-4">
            <div className="flex items-center justify-between gap-2"><strong>Training need {index + 1}</strong>
              {editable && <Button type="button" size="sm" variant="ghost" data-testid={`button-remove-training-${index}`}
                onClick={() => needs.remove(index)}>Remove</Button>}</div>
            <div className="space-y-1"><Label htmlFor={`training-subject-${index}`}>Subject</Label>
              <select id={`training-subject-${index}`} data-testid={`select-training-subject-${index}`} disabled={!editable}
                {...form.register(`trainingNeeds.${index}.subject`)} className="flex h-10 w-full rounded-md border bg-background px-3 text-sm">
                {TRAINING_SUBJECTS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select></div>
            <div className="space-y-1"><Label htmlFor={`carer-request-${index}`}>Carer: What additional training or support do you feel you need? (write “None stated” if not requested)</Label>
              <Textarea id={`carer-request-${index}`} data-testid={`input-carer-request-${index}`} disabled={!editable}
                maxLength={1000} {...form.register(`trainingNeeds.${index}.carerRequest`)} /><NarrativeAssist label="Carer: What additional training or support do you feel you need?" value={values.trainingNeeds?.[index]?.carerRequest ?? ""} onApply={text => form.setValue(`trainingNeeds.${index}.carerRequest`, text, { shouldDirty: true })} maxLength={1000} disabled={!editable} /></div>
            <div className="space-y-1"><Label htmlFor={`mentor-recommendation-${index}`}>Mentor: What additional training needs did you identify from this visit?</Label>
              <Textarea id={`mentor-recommendation-${index}`} data-testid={`input-mentor-recommendation-${index}`} disabled={!editable}
                maxLength={1000} {...form.register(`trainingNeeds.${index}.mentorRecommendation`)} /><NarrativeAssist label="Mentor: What additional training needs did you identify from this visit?" value={values.trainingNeeds?.[index]?.mentorRecommendation ?? ""} onApply={text => form.setValue(`trainingNeeds.${index}.mentorRecommendation`, text, { shouldDirty: true })} maxLength={1000} disabled={!editable} /></div>
            <div className="space-y-1"><Label htmlFor={`training-action-${index}`}>Action required (link an accountable action below)</Label>
              <Textarea id={`training-action-${index}`} data-testid={`input-training-action-${index}`} disabled={!editable}
                maxLength={500} {...form.register(`trainingNeeds.${index}.actionRequired`)} /><NarrativeAssist label="Action required (must match linked action title)" value={values.trainingNeeds?.[index]?.actionRequired ?? ""} onApply={text => form.setValue(`trainingNeeds.${index}.actionRequired`, text, { shouldDirty: true })} maxLength={500} disabled={!editable} /></div>
            {(() => {
              const title = trainingNeeds?.[index]?.actionRequired?.trim() ?? "";
              const linked = !!title && check.actions.some((action) =>
                action.observationKey === null && action.title.trim().toLocaleLowerCase("en-GB") === title.toLocaleLowerCase("en-GB"));
              return <div className="flex flex-wrap items-center gap-2 text-sm">
                <span className={linked ? "text-emerald-700" : "text-amber-700"}>
                  {linked ? "Accountable action linked (owner and due date recorded)" : "Needs a General follow-up action with this exact title, owner and due date before submission"}
                </span>
                {editable && <Button type="button" size="sm" variant="outline"
                  data-testid={`button-prepare-training-action-${index}`} disabled={!title}
                  onClick={() => {
                    setActionKey(null);
                    setActionTitle(title);
                    setPreparedTrainingTitle(title);
                    document.getElementById("visit-actions")?.scrollIntoView({ behavior: "smooth" });
                  }}>Prepare action</Button>}
              </div>;
            })()}
          </div>)}
          {editable && <Button type="button" variant="outline" data-testid="button-add-training"
            onClick={() => {
              form.setValue("trainingAssessment", "identified", { shouldDirty: true });
              needs.append({ subject: "medication", carerRequest: "", mentorRecommendation: "", actionRequired: "" });
            }}><Plus className="mr-2 size-4" /> Add training need</Button>}
          <p className="text-xs text-muted-foreground">Each identified training need must have a General follow-up action whose title exactly matches its Action required text (ignoring capitalisation), plus a responsible owner and due date. Save this draft before adding an action; follow-up and completion are tracked below.</p>
        </CardContent></Card>
        <Card><CardHeader><CardTitle>Strengths & feedback</CardTitle></CardHeader><CardContent className="space-y-4">
          <div className="space-y-1"><Label htmlFor="strengths">What went well?</Label><Textarea id="strengths" data-testid="input-strengths" maxLength={2000} disabled={!editable} {...form.register("strengths")} /><NarrativeAssist label="What went well?" value={values.strengths ?? ""} onApply={text => form.setValue("strengths", text, { shouldDirty: true })} maxLength={2000} disabled={!editable} /></div>
          <div className="space-y-1"><Label htmlFor="feedback">Feedback given and follow-up</Label><Textarea id="feedback" data-testid="input-feedback" maxLength={2000} disabled={!editable} {...form.register("feedback")} /><NarrativeAssist label="Feedback given and follow-up" value={values.feedback ?? ""} onApply={text => form.setValue("feedback", text, { shouldDirty: true })} maxLength={2000} disabled={!editable} /></div>
        </CardContent></Card>
        <div data-testid="visit-check-completeness" className="rounded-md border p-4 text-sm">
          <h2 className="font-semibold">Unanswered items (optional)</h2>
          <p className="text-muted-foreground">Save or submit at any point. These items are not required; unanswered results stay pending and do not count as meeting the standard.</p>
          {(() => {
            const unanswered = unansweredItems(values);
            return unanswered.length ? <ul className="mt-2 list-disc space-y-1 pl-5">
              {unanswered.map((item) => <li key={item}>{item}</li>)}
            </ul> : <p className="mt-2 text-emerald-700">No unanswered items.</p>;
          })()}
        </div>
        {error && <p role="alert" data-testid="error-visit-check" className="rounded-md bg-destructive/10 p-3 text-sm text-destructive">{error}</p>}
        {editable && <div className="flex flex-wrap gap-2">
          <Button type="submit" data-testid="button-save-check" disabled={update.isPending}>Save draft</Button>
          <Button type="button" variant="secondary" data-testid="button-submit-check" disabled={submit.isPending || update.isPending}
            onClick={() => void saveAndSubmit()}>Save & submit</Button>
          <Button type="button" variant="outline" data-testid="button-delete-check" disabled={remove.isPending} onClick={() => {
            if (!window.confirm("Delete this draft and its actions? This cannot be undone.")) return;
            void run(async () => {
              await remove.mutateAsync({ id });
              await queryClient.invalidateQueries({ queryKey: getListVisitSpotChecksQueryKey() });
              setLocation("/visit-spot-checks");
            }, "Draft deleted.");
          }}><Trash2 className="mr-2 size-4" /> Delete draft</Button>
        </div>}
      </form>
    </Form>
    <Card id="visit-actions"><CardHeader><CardTitle>Accountable actions</CardTitle></CardHeader><CardContent className="space-y-5">
      {!check.actions.length && <p className="text-sm text-muted-foreground">No actions recorded. Actions are optional for submission; follow local escalation procedures for urgent concerns.</p>}
      {check.actions.map((action) => <div key={action.id} className="rounded-md border p-3 text-sm space-y-2" data-testid={`action-${action.id}`}>
        <div className="flex flex-wrap justify-between gap-2"><strong>{action.title}</strong><Badge variant={action.completed ? "secondary" : "outline"}>{action.completed ? "Completed" : "Open"}</Badge></div>
        <p>Owner: {action.owner} · Due: {action.dueDate} {action.observationKey ? `· ${OBSERVATIONS.find((item) => item.key === action.observationKey)?.title ?? action.observationKey}` : ""}</p>
        {action.completionNotes && <p>Completion: {action.completionNotes}</p>}
        {actionEditable && <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" data-testid={`button-edit-action-${action.id}`} onClick={() => {
            const title = window.prompt("Action", action.title); if (title === null) return;
            const owner = window.prompt("Responsible owner", action.owner); if (owner === null) return;
            const dueDate = window.prompt("Due date (YYYY-MM-DD)", action.dueDate); if (dueDate === null) return;
            const completionNotes = window.prompt("Completion / progress notes", action.completionNotes ?? ""); if (completionNotes === null) return;
            void run(() => updateAction.mutateAsync({ id, actionId: action.id, data: {
              title, owner, dueDate, completionNotes: completionNotes || null,
            } }), "Action updated.");
          }}>Edit action</Button>
          <Button size="sm" variant="outline" data-testid={`button-complete-action-${action.id}`}
            onClick={() => {
              const notes = action.completed ? action.completionNotes : window.prompt("What was completed? Record evidence of follow-up.", action.completionNotes ?? "");
              if (notes === null) return;
              void run(() => updateAction.mutateAsync({ id, actionId: action.id, data: {
                completed: !action.completed, completionNotes: notes || null,
              } }), "Action status updated.");
            }}>
            {action.completed ? "Reopen" : "Mark complete"}
          </Button>
          {editable && <Button size="sm" variant="ghost" data-testid={`button-delete-action-${action.id}`}
            onClick={() => void run(() => deleteAction.mutateAsync({ id, actionId: action.id }), "Action deleted.")}>Delete</Button>}
        </div>}
      </div>)}
      {actionEditable && <div className="space-y-3 border-t pt-4">
        <h3 className="font-semibold">Add action</h3>
        {preparedTrainingTitle !== null && <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="text-amber-700">Training follow-up prepared: General follow-up and exact matching title are locked. Enter an owner and due date.</span>
          <Button type="button" variant="outline" size="sm" onClick={() => {
            setPreparedTrainingTitle(null);
            setActionTitle("");
          }}>Cancel preparation</Button>
        </div>}
        {editable && form.formState.isDirty && <p className="text-sm text-amber-700">Save your observation changes before adding an action.</p>}
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1"><Label htmlFor="action-key">Related observation</Label><select id="action-key" data-testid="select-action-observation" value={actionKey ?? ""}
            disabled={preparedTrainingTitle !== null}
            onChange={(e) => setActionKey((e.target.value || null) as VisitSpotCheckActionInput["observationKey"])} className="flex h-10 w-full rounded-md border bg-background px-3 text-sm">
            <option value="">General follow-up</option>{OBSERVATIONS.map((item) => <option key={item.key} value={item.key}>{item.title}</option>)}
          </select></div>
          <div className="space-y-1"><Label htmlFor="action-due">Due date</Label><Input id="action-due" type="date" data-testid="input-action-due" value={actionDue} onChange={(e) => setActionDue(e.target.value)} /></div>
          <div className="space-y-1"><Label htmlFor="action-title">Action required</Label><Input id="action-title" data-testid="input-action-title" maxLength={500} readOnly={preparedTrainingTitle !== null} value={preparedTrainingTitle ?? actionTitle} onChange={(e) => setActionTitle(e.target.value)} /></div>
          <div className="space-y-1"><Label htmlFor="action-owner">Responsible owner</Label><Input id="action-owner" data-testid="input-action-owner" maxLength={200} value={actionOwner} onChange={(e) => setActionOwner(e.target.value)} /></div>
        </div>
        <Button type="button" variant="secondary" data-testid="button-add-action" disabled={addAction.isPending || (editable && form.formState.isDirty)}
          onClick={() => void run(async () => {
            await addAction.mutateAsync({ id, data: { observationKey: preparedTrainingTitle !== null ? null : actionKey, title: preparedTrainingTitle ?? actionTitle, owner: actionOwner, dueDate: actionDue } });
            setActionTitle(""); setActionOwner(""); setActionDue(""); setActionKey(null); setPreparedTrainingTitle(null);
          }, "Action added.")}><Plus className="mr-2 size-4" /> Add action</Button>
      </div>}
    </CardContent></Card>
    {manager && check.status !== "draft" && <Card><CardHeader><CardTitle>Manager review</CardTitle></CardHeader><CardContent className="space-y-3">
      {check.reviewedAt ? <p className="text-sm">Reviewed by {check.reviewedByName} on {new Date(check.reviewedAt).toLocaleString()}.
        {check.reviewNotes && <span className="block mt-2">Review note: {check.reviewNotes}</span>}</p> :
        <><Label htmlFor="review-notes">Review notes (optional)</Label><Textarea id="review-notes" data-testid="input-review-notes"
          value={reviewNote} onChange={(e) => setReviewNote(e.target.value)} maxLength={2000} />
          <NarrativeAssist label="Manager review notes" value={reviewNote} onApply={setReviewNote} maxLength={2000} disabled={review.isPending} />
          <Button data-testid="button-review-check" disabled={review.isPending}
            onClick={() => void run(() => review.mutateAsync({ id, data: { reviewNotes: reviewNote || null } }), "Review recorded.")}>
            Record review</Button></>}
      <p className="text-xs text-muted-foreground">Actions can be updated after review without changing the mentor's original observations.</p>
    </CardContent></Card>}
  </div>;
}