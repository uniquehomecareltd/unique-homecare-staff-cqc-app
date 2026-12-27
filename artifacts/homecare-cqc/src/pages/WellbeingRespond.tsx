import { useState, useEffect, useRef } from "react";
import { useParams } from "wouter";
import { NarrativeAssist } from "@/components/NarrativeAssist";
import { useGetStaffSurveyByToken, getGetStaffSurveyByTokenQueryKey, useSubmitStaffSurveyResponse } from "@workspace/api-client-react";
import { Card, CardContent } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Progress } from "@/components/ui/progress";
import { CheckCircle2, Loader2, Heart } from "lucide-react";
import { cn } from "@/lib/utils";

// ─── Wellbeing question set (mirrors StaffSurveyForm) ─────────────────────────
const WB_SECTIONS = [
  {
    key: "wb_emotional",
    label: "Emotional & Psychological Wellbeing",
    description: "Stress, anxiety, resilience and mental health at work",
    color: "bg-purple-50 border-purple-200",
    labelColor: "text-purple-700",
    questions: [
      { key: "wb_e1", text: "How would you rate your overall emotional wellbeing at work over the past month?" },
      { key: "wb_e2", text: "Do you ever feel overwhelmed or stressed by the demands of your role? If yes, what are the main causes?" },
      { key: "wb_e3", text: "How well do you feel you cope with the emotional aspects of providing personal and end-of-life care?" },
      { key: "wb_e4", text: "Are you aware of the emotional and psychological support available to you (e.g. EAP, supervision, peer support)?" },
    ],
  },
  {
    key: "wb_workload",
    label: "Workload, Rota & Work-Life Balance",
    description: "Manageability of workload, scheduling and rest",
    color: "bg-amber-50 border-amber-200",
    labelColor: "text-amber-700",
    questions: [
      { key: "wb_w1", text: "Do you feel your workload and number of visits are manageable within the hours you are contracted to work?" },
      { key: "wb_w2", text: "How satisfied are you with your rota — do you receive enough notice of your shifts and feel the rota is fair?" },
      { key: "wb_w3", text: "Are you able to take adequate breaks during your working day?" },
      { key: "wb_w4", text: "Do you feel your role allows you to maintain a healthy balance between work and personal life?" },
    ],
  },
  {
    key: "wb_physical",
    label: "Physical Health & Safety",
    description: "Physical wellbeing, lone working and environmental safety",
    color: "bg-rose-50 border-rose-200",
    labelColor: "text-rose-700",
    questions: [
      { key: "wb_p1", text: "Do you have any physical health concerns related to your work (e.g. back pain, fatigue from moving & handling)? Are these being addressed?" },
      { key: "wb_p2", text: "Do you feel safe when working alone in service users' homes? Is there anything that could improve your lone-working experience?" },
      { key: "wb_p3", text: "Do you feel you have the right equipment and PPE to carry out your work safely and comfortably?" },
    ],
  },
  {
    key: "wb_support",
    label: "Support, Recognition & Team Culture",
    description: "Management support, peer relationships and feeling valued",
    color: "bg-sky-50 border-sky-200",
    labelColor: "text-sky-700",
    questions: [
      { key: "wb_s1", text: "Do you feel valued and appreciated for the work you do by your manager and the organisation?" },
      { key: "wb_s2", text: "How well supported do you feel by your line manager when you have a problem or concern?" },
      { key: "wb_s3", text: "How would you describe the relationship and team culture among your colleagues?" },
      { key: "wb_s4", text: "Do you feel confident that concerns or suggestions you raise will be listened to and acted upon?" },
    ],
  },
  {
    key: "wb_meaning",
    label: "Job Satisfaction, Growth & Purpose",
    description: "Meaning, development and career progression",
    color: "bg-emerald-50 border-emerald-200",
    labelColor: "text-emerald-700",
    questions: [
      { key: "wb_m1", text: "How meaningful do you find your work, and do you feel you are making a positive difference to the people you support?" },
      { key: "wb_m2", text: "Are you satisfied with the training and development opportunities available to you?" },
      { key: "wb_m3", text: "Is there anything the organisation could do to better support your wellbeing at work?" },
    ],
  },
] as const;

const ALL_QUESTIONS = WB_SECTIONS.flatMap(s => s.questions.map(q => ({ ...q, section: s.key })));
const TOTAL = ALL_QUESTIONS.length;

const RATING_OPTIONS = [
  { v: 1, label: "Poor",      bg: "bg-rose-500 text-white border-rose-500" },
  { v: 2, label: "Fair",      bg: "bg-amber-500 text-white border-amber-500" },
  { v: 3, label: "Good",      bg: "bg-blue-500 text-white border-blue-500" },
  { v: 4, label: "Very Good", bg: "bg-emerald-500 text-white border-emerald-500" },
];

type AnswerMap = Record<string, { rating?: number | null; notes?: string }>;

export default function WellbeingRespond() {
  const { token } = useParams<{ token: string }>();

  const { data: survey, isLoading, isError } = useGetStaffSurveyByToken(token, {
    query: { enabled: !!token, retry: false, queryKey: getGetStaffSurveyByTokenQueryKey(token) },
  });
  const submit = useSubmitStaffSurveyResponse();

  const [answers, setAnswers] = useState<AnswerMap>({});
  const [submitted, setSubmitted] = useState(false);
  const [saveStatus, setSaveStatus] = useState<"idle" | "saving" | "saved">("idle");
  const initRef = useRef(false);
  const lastSavedRef = useRef("");
  const timerRef = useRef<NodeJS.Timeout | undefined>(undefined);
  const mutateFnRef = useRef(submit.mutate);
  mutateFnRef.current = submit.mutate;

  useEffect(() => {
    if (survey && !initRef.current) {
      initRef.current = true;
      const map: AnswerMap = {};
      survey.answers?.forEach(a => {
        map[a.questionKey] = { rating: a.rating, notes: a.notes ?? "" };
      });
      setAnswers(map);
      lastSavedRef.current = JSON.stringify(map);
      if (survey.status === "complete") setSubmitted(true);
    }
  }, [survey]);

  // Auto-save debounced
  useEffect(() => {
    if (!initRef.current) return;
    const json = JSON.stringify(answers);
    if (json === lastSavedRef.current) return;
    setSaveStatus("saving");
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      const payload = ALL_QUESTIONS.map(q => ({
        section: q.section,
        questionKey: q.key,
        rating: answers[q.key]?.rating ?? null,
        notes: answers[q.key]?.notes ?? null,
      }));
      mutateFnRef.current({ token, data: { answers: payload } }, {
        onSuccess: () => {
          setSaveStatus("saved");
          lastSavedRef.current = json;
          setTimeout(() => setSaveStatus(s => s === "saved" ? "idle" : s), 2000);
        },
        onError: () => setSaveStatus("idle"),
      });
    }, 1500);
    return () => { if (timerRef.current) clearTimeout(timerRef.current); };
  }, [answers, token]);

  const setAnswer = (key: string, field: "rating" | "notes", val: number | string | null) =>
    setAnswers(prev => ({ ...prev, [key]: { ...prev[key], [field]: val } }));

  const handleSubmit = () => {
    const payload = ALL_QUESTIONS.map(q => ({
      section: q.section,
      questionKey: q.key,
      rating: answers[q.key]?.rating ?? null,
      notes: answers[q.key]?.notes ?? null,
    }));
    submit.mutate({ token, data: { answers: payload } }, {
      onSuccess: () => setSubmitted(true),
    });
  };

  const answeredCount = ALL_QUESTIONS.filter(q => answers[q.key]?.rating != null).length;
  const progress = Math.round((answeredCount / TOTAL) * 100);

  if (isLoading) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
        <div className="w-full max-w-2xl space-y-4">
          <Skeleton className="h-10 w-48 mx-auto" />
          <Skeleton className="h-32 w-full" />
          <Skeleton className="h-48 w-full" />
        </div>
      </div>
    );
  }

  if (isError || !survey) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
        <div className="text-center max-w-sm">
          <p className="text-2xl mb-3">🔗</p>
          <h1 className="text-lg font-semibold mb-2">Link not found</h1>
          <p className="text-muted-foreground text-sm">This wellbeing survey link is invalid or has expired. Please contact your manager for a new link.</p>
        </div>
      </div>
    );
  }

  if (submitted) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
        <div className="text-center max-w-sm">
          <CheckCircle2 className="w-14 h-14 text-emerald-500 mx-auto mb-4" />
          <h1 className="text-xl font-bold mb-2">Thank you, {survey.staffName}!</h1>
          <p className="text-muted-foreground text-sm">Your wellbeing survey has been submitted. Your responses are confidential and will be reviewed by your manager to help improve your experience at work.</p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 pb-24">
      {/* Header */}
      <div className="bg-white border-b sticky top-0 z-10">
        <div className="max-w-2xl mx-auto px-4 py-4 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Heart className="w-5 h-5 text-rose-500" />
            <span className="font-semibold text-sm">Staff Wellbeing Survey</span>
          </div>
          <div className="flex items-center gap-3">
            {saveStatus === "saving" && <span className="text-xs text-muted-foreground flex items-center gap-1"><Loader2 className="w-3 h-3 animate-spin" /> Saving…</span>}
            {saveStatus === "saved" && <span className="text-xs text-emerald-600 flex items-center gap-1"><CheckCircle2 className="w-3 h-3" /> Saved</span>}
            <span className="text-xs text-muted-foreground">{answeredCount}/{TOTAL}</span>
          </div>
        </div>
        <div className="max-w-2xl mx-auto px-4 pb-3">
          <Progress value={progress} className="h-1.5" />
        </div>
      </div>

      <div className="max-w-2xl mx-auto px-4 py-6 space-y-6">
        {/* Intro */}
        <div className="bg-white rounded-xl border p-5 space-y-2">
          <h1 className="text-lg font-bold">Hello, {survey.staffName} 👋</h1>
          <p className="text-sm text-muted-foreground leading-relaxed">
            This short survey helps Unique Homecare understand how you're feeling at work. Your responses are <strong>confidential</strong> and will only be used to improve your experience. Please answer honestly — there are no right or wrong answers.
          </p>
          <p className="text-xs text-muted-foreground">Rate each statement from 1 (Poor) to 4 (Very Good) and add any comments you'd like to share.</p>
        </div>

        {/* Section cards */}
        {WB_SECTIONS.map(section => (
          <div key={section.key} className="space-y-3">
            <div className={cn("rounded-lg border p-4", section.color)}>
              <h2 className={cn("font-semibold text-base", section.labelColor)}>{section.label}</h2>
              <p className="text-xs text-muted-foreground mt-0.5">{section.description}</p>
            </div>

            {section.questions.map((q, idx) => {
              const ans = answers[q.key] ?? {};
              return (
                <Card key={q.key} className="border-border/60">
                  <CardContent className="p-4 space-y-3">
                    <p className="text-sm font-medium leading-relaxed">
                      <span className="text-muted-foreground font-normal mr-1.5">{idx + 1}.</span>
                      {q.text}
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {RATING_OPTIONS.map(opt => (
                        <button
                          key={opt.v}
                          type="button"
                          onClick={() => setAnswer(q.key, "rating", ans.rating === opt.v ? null : opt.v)}
                          className={cn(
                            "px-3 py-1.5 rounded-md text-sm font-medium border transition-colors",
                            ans.rating === opt.v ? opt.bg : "border-border text-muted-foreground hover:bg-muted"
                          )}
                        >
                          {opt.v} — {opt.label}
                        </button>
                      ))}
                    </div>
                    <Textarea
                      placeholder="Any comments? (optional)"
                      className="min-h-[64px] resize-none text-sm"
                      value={ans.notes ?? ""}
                      onChange={e => setAnswer(q.key, "notes", e.target.value)}
                    />
                    <NarrativeAssist label={`${q.text}: Comments`} value={ans.notes ?? ""} onApply={text => setAnswer(q.key, "notes", text)} access={{ kind: "wellbeing", token }} />
                  </CardContent>
                </Card>
              );
            })}
          </div>
        ))}

        {/* Submit */}
        <div className="bg-white rounded-xl border p-5 space-y-3">
          <p className="text-sm text-muted-foreground">Once you submit, your manager will be able to see your responses and follow up with you in your next supervision or 1:1.</p>
          <Button
            className="w-full"
            size="lg"
            onClick={handleSubmit}
            disabled={submit.isPending || answeredCount < TOTAL}
          >
            {submit.isPending ? <><Loader2 className="w-4 h-4 mr-2 animate-spin" /> Submitting…</> : "Submit Wellbeing Survey"}
          </Button>
          {answeredCount < TOTAL && (
            <p className="text-xs text-center text-muted-foreground">{TOTAL - answeredCount} question{TOTAL - answeredCount !== 1 ? "s" : ""} still to rate</p>
          )}
        </div>
      </div>
    </div>
  );
}
