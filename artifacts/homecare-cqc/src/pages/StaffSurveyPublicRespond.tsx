import { useState, useEffect, useRef } from "react";
import { useParams } from "wouter";
import { NarrativeAssist } from "@/components/NarrativeAssist";
import { useGetStaffSurveyByToken, getGetStaffSurveyByTokenQueryKey, useSubmitStaffSurveyResponse } from "@workspace/api-client-react";
import { Card, CardContent } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Progress } from "@/components/ui/progress";
import { CheckCircle2, Loader2, ClipboardList } from "lucide-react";
import { cn } from "@/lib/utils";

// ─── Question sets (mirrors StaffSurveyForm) ──────────────────────────────────

const SECTIONS = [
  {
    key: "safe", label: "Safe", description: "How you practise safely and manage risk",
    color: "bg-rose-50 border-rose-200", labelColor: "text-rose-700",
    questions: [
      { key: "safe_1", text: "How do you ensure you always follow infection control procedures, including correct PPE use?" },
      { key: "safe_2", text: "What would you do if you identified a safeguarding concern during a visit?" },
      { key: "safe_3", text: "How do you manage medicines safely and what do you do if you make or notice an error?" },
      { key: "safe_4", text: "How do you identify and respond to a change in a service user's condition?" },
      { key: "safe_5", text: "Do you feel safe working alone, and are you aware of the lone-working procedures?" },
    ],
  },
  {
    key: "effective", label: "Effective", description: "Competence, training and outcomes",
    color: "bg-blue-50 border-blue-200", labelColor: "text-blue-700",
    questions: [
      { key: "eff_1", text: "Which training have you completed recently, and how has it helped you in your role?" },
      { key: "eff_2", text: "Are there any areas where you feel you would benefit from additional training or support?" },
      { key: "eff_3", text: "How do you ensure you follow care plans accurately and achieve the outcomes set for each individual?" },
      { key: "eff_4", text: "How do you record your visits, and what do you do if the care plan needs updating?" },
      { key: "eff_5", text: "How do you promote healthy eating and hydration during your visits?" },
    ],
  },
  {
    key: "caring", label: "Caring", description: "Compassion, dignity and relationships",
    color: "bg-pink-50 border-pink-200", labelColor: "text-pink-700",
    questions: [
      { key: "care_1", text: "How do you ensure service users feel listened to and their wishes are respected during every visit?" },
      { key: "care_2", text: "Describe how you protect the dignity and privacy of service users, particularly during personal care." },
      { key: "care_3", text: "How do you support the emotional wellbeing of service users who may be lonely or anxious?" },
      { key: "care_4", text: "How do you involve service users in making decisions about their own care?" },
    ],
  },
  {
    key: "responsive", label: "Responsive", description: "Person-centred care and flexibility",
    color: "bg-amber-50 border-amber-200", labelColor: "text-amber-700",
    questions: [
      { key: "resp_1", text: "How do you adapt your approach to meet the individual preferences and routines of each service user?" },
      { key: "resp_2", text: "What do you do if a service user or family member raises a concern or complaint with you?" },
      { key: "resp_3", text: "How do you ensure that cultural, religious and lifestyle preferences are respected during care delivery?" },
      { key: "resp_4", text: "Can you describe a time when you had to respond to an unexpected change in a service user's needs?" },
    ],
  },
  {
    key: "well_led", label: "Well-led", description: "Engagement, values and development",
    color: "bg-purple-50 border-purple-200", labelColor: "text-purple-700",
    questions: [
      { key: "wl_1", text: "How do you feel about the support and communication you receive from the management team?" },
      { key: "wl_2", text: "Do you feel confident raising concerns with your manager, and have you ever done so? What happened?" },
      { key: "wl_3", text: "What does Unique Homecare's mission mean to you personally, and how do you reflect it in your work?" },
      { key: "wl_4", text: "Where do you see yourself developing in your role over the next 6–12 months?" },
      { key: "wl_5", text: "Is there anything we could do to better support you or improve how the service is run?" },
      { key: "wl_6", text: "How satisfied are you with your workload, rota and working conditions overall?" },
    ],
  },
] as const;


const WB_SECTIONS = [
  {
    key: "wb_emotional", label: "Emotional & Psychological Wellbeing",
    description: "Stress, anxiety, resilience and mental health at work",
    color: "bg-purple-50 border-purple-200", labelColor: "text-purple-700",
    questions: [
      { key: "wb_e1", text: "How would you rate your overall emotional wellbeing at work over the past month?" },
      { key: "wb_e2", text: "Do you ever feel overwhelmed or stressed by the demands of your role? If yes, what are the main causes?" },
      { key: "wb_e3", text: "How well do you feel you cope with the emotional aspects of providing personal and end-of-life care?" },
      { key: "wb_e4", text: "Are you aware of the emotional and psychological support available to you (e.g. EAP, supervision, peer support)?" },
    ],
  },
  {
    key: "wb_workload", label: "Workload, Rota & Work-Life Balance",
    description: "Manageability of workload, scheduling and rest",
    color: "bg-amber-50 border-amber-200", labelColor: "text-amber-700",
    questions: [
      { key: "wb_w1", text: "Do you feel your workload and number of visits are manageable within the hours you are contracted to work?" },
      { key: "wb_w2", text: "How satisfied are you with your rota — do you receive enough notice of your shifts and feel the rota is fair?" },
      { key: "wb_w3", text: "Are you able to take adequate breaks during your working day?" },
      { key: "wb_w4", text: "Do you feel your role allows you to maintain a healthy balance between work and personal life?" },
    ],
  },
  {
    key: "wb_physical", label: "Physical Health & Safety",
    description: "Physical wellbeing, lone working and environmental safety",
    color: "bg-rose-50 border-rose-200", labelColor: "text-rose-700",
    questions: [
      { key: "wb_p1", text: "Do you have any physical health concerns related to your work (e.g. back pain, fatigue)? Are these being addressed?" },
      { key: "wb_p2", text: "Do you feel safe when working alone in service users' homes? Is there anything that could improve your lone-working experience?" },
      { key: "wb_p3", text: "Do you feel you have the right equipment and PPE to carry out your work safely and comfortably?" },
    ],
  },
  {
    key: "wb_support", label: "Support, Recognition & Team Culture",
    description: "Management support, peer relationships and feeling valued",
    color: "bg-sky-50 border-sky-200", labelColor: "text-sky-700",
    questions: [
      { key: "wb_s1", text: "Do you feel valued and appreciated for the work you do by your manager and the organisation?" },
      { key: "wb_s2", text: "How well supported do you feel by your line manager when you have a problem or concern?" },
      { key: "wb_s3", text: "How would you describe the relationship and team culture among your colleagues?" },
      { key: "wb_s4", text: "Do you feel confident that concerns or suggestions you raise will be listened to and acted upon?" },
    ],
  },
  {
    key: "wb_meaning", label: "Job Satisfaction, Growth & Purpose",
    description: "Meaning, development and career progression",
    color: "bg-emerald-50 border-emerald-200", labelColor: "text-emerald-700",
    questions: [
      { key: "wb_m1", text: "How meaningful do you find your work, and do you feel you are making a positive difference to the people you support?" },
      { key: "wb_m2", text: "Are you satisfied with the training and development opportunities available to you?" },
      { key: "wb_m3", text: "Is there anything the organisation could do to better support your wellbeing at work?" },
    ],
  },
] as const;

const MGMT_SECTIONS = [
  {
    key: "mgmt_leadership", label: "Leadership & Direction",
    description: "Vision, values, decision-making and leading by example",
    color: "bg-purple-50 border-purple-200", labelColor: "text-purple-700",
    questions: [
      { key: "mgmt_l1", text: "How do you model and promote the values and culture of Unique Homecare in your day-to-day leadership?" },
      { key: "mgmt_l2", text: "How do you ensure the team has a clear understanding of priorities and direction at any given time?" },
      { key: "mgmt_l3", text: "How confident are you in making decisions independently, and when do you escalate?" },
      { key: "mgmt_l4", text: "How do you manage competing demands and ensure the right things get done first?" },
      { key: "mgmt_l5", text: "How do you respond when a decision you made didn't produce the outcome you expected?" },
    ],
  },
  {
    key: "mgmt_governance", label: "Governance & Compliance",
    description: "Oversight of quality, audits, CQC compliance and record-keeping",
    color: "bg-blue-50 border-blue-200", labelColor: "text-blue-700",
    questions: [
      { key: "mgmt_g1", text: "How do you monitor that policies, procedures and care standards are being followed consistently?" },
      { key: "mgmt_g2", text: "How do you use audits, spot-checks or data to identify quality issues and drive improvement?" },
      { key: "mgmt_g3", text: "How confident are you in the organisation's readiness for a CQC inspection right now — and what needs strengthening?" },
      { key: "mgmt_g4", text: "How do you ensure records, documentation and reporting are accurate and up to date?" },
      { key: "mgmt_g5", text: "How do you ensure incidents and near misses are reported, investigated and learned from?" },
    ],
  },
  {
    key: "mgmt_people", label: "People Management",
    description: "Supervision, recruitment, performance and staff wellbeing",
    color: "bg-rose-50 border-rose-200", labelColor: "text-rose-700",
    questions: [
      { key: "mgmt_p1", text: "How do you ensure staff feel supported and are receiving regular, meaningful supervision?" },
      { key: "mgmt_p2", text: "How do you identify and act on development needs or performance concerns in your team?" },
      { key: "mgmt_p3", text: "How do you manage safer recruitment and ensure all pre-employment checks are completed and recorded?" },
      { key: "mgmt_p4", text: "How do you handle staff absence, lateness or conduct issues in a fair and consistent way?" },
      { key: "mgmt_p5", text: "What are you doing to support the wellbeing of your admin team and prevent burnout?" },
    ],
  },
  {
    key: "mgmt_communication", label: "Communication & Stakeholder Engagement",
    description: "Families, professionals, team communication and complaints",
    color: "bg-amber-50 border-amber-200", labelColor: "text-amber-700",
    questions: [
      { key: "mgmt_c1", text: "How do you ensure families and service users are kept informed and involved in decisions about care?" },
      { key: "mgmt_c2", text: "How do you manage complaints and concerns from service users or families — and ensure lessons are learned?" },
      { key: "mgmt_c3", text: "How do you ensure communication between admin, care staff and external professionals is timely and effective?" },
      { key: "mgmt_c4", text: "How do you make sure important information reaches the whole team consistently?" },
    ],
  },
  {
    key: "mgmt_improvement", label: "Service Improvement & Learning",
    description: "Identifying improvements, innovation and professional development",
    color: "bg-emerald-50 border-emerald-200", labelColor: "text-emerald-700",
    questions: [
      { key: "mgmt_i1", text: "What service improvements have you led or contributed to recently, and what impact did they have?" },
      { key: "mgmt_i2", text: "What training or development have you completed in the last 12 months, and what would you like to do next?" },
      { key: "mgmt_i3", text: "How do you stay up to date with changes in CQC regulation, sector guidance or best practice?" },
      { key: "mgmt_i4", text: "Where do you see your management role developing over the next year — and what support do you need?" },
    ],
  },
] as const;

type Section = { key: string; label: string; description: string; color: string; labelColor: string; questions: readonly { key: string; text: string }[] };

function getSections(surveyType: string): Section[] {
  if (surveyType === "wellbeing") return WB_SECTIONS as unknown as Section[];
  if (surveyType === "management") return MGMT_SECTIONS as unknown as Section[];
  return SECTIONS as unknown as Section[];
}

function getAllQuestions(surveyType: string) {
  return getSections(surveyType).flatMap(s => s.questions.map(q => ({ ...q, section: s.key })));
}

const SURVEY_LABELS: Record<string, string> = {
  supervision: "Supervision",
  appraisal: "Annual Appraisal",
  return_to_work: "Return to Work",
  wellbeing: "Wellbeing Survey",
  management: "Management Review",
};

const RATING_OPTIONS = [
  { v: 1, label: "Poor",      bg: "bg-rose-500 text-white border-rose-500" },
  { v: 2, label: "Fair",      bg: "bg-amber-500 text-white border-amber-500" },
  { v: 3, label: "Good",      bg: "bg-blue-500 text-white border-blue-500" },
  { v: 4, label: "Very Good", bg: "bg-emerald-500 text-white border-emerald-500" },
];

type AnswerMap = Record<string, { rating?: number | null; notes?: string }>;

export default function StaffSurveyPublicRespond() {
  const { token } = useParams<{ token: string }>();

  const { data: survey, isLoading, isError, error, refetch } = useGetStaffSurveyByToken(token, {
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

  const surveyType = survey?.surveyType ?? "";
  const allQuestions = getAllQuestions(surveyType);
  const sections = getSections(surveyType);
  const isWellbeing = surveyType === "wellbeing";
  const total = allQuestions.length;

  useEffect(() => {
    if (survey && !initRef.current) {
      initRef.current = true;
      const map: AnswerMap = {};
      survey.answers?.forEach(a => { map[a.questionKey] = { rating: a.rating, notes: a.notes ?? "" }; });
      setAnswers(map);
      lastSavedRef.current = JSON.stringify(map);
      if (survey.status === "complete") setSubmitted(true);
    }
  }, [survey]);

  useEffect(() => {
    if (!initRef.current) return;
    const json = JSON.stringify(answers);
    if (json === lastSavedRef.current) return;
    setSaveStatus("saving");
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      const payload = allQuestions.map(q => ({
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
  }, [answers, token, allQuestions]);

  const setAnswer = (key: string, field: "rating" | "notes", val: number | string | null) =>
    setAnswers(prev => ({ ...prev, [key]: { ...prev[key], [field]: val } }));

  const handleSubmit = () => {
    const payload = allQuestions.map(q => ({
      section: q.section,
      questionKey: q.key,
      rating: answers[q.key]?.rating ?? null,
      notes: answers[q.key]?.notes ?? null,
    }));
    submit.mutate({ token, data: { answers: payload, complete: true } }, { onSuccess: () => setSubmitted(true) });
  };

  // For reflective surveys require at least a note per question; for wellbeing require a rating
  const answeredCount = isWellbeing
    ? allQuestions.filter(q => answers[q.key]?.rating != null).length
    : allQuestions.filter(q => (answers[q.key]?.notes ?? "").trim().length > 0).length;

  const progress = total > 0 ? Math.round((answeredCount / total) * 100) : 0;
  const label = SURVEY_LABELS[surveyType] ?? "Staff Survey";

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
    const notFound = !token || (error && "status" in error && error.status === 404);
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
        <div className="text-center max-w-sm">
          <p className="text-2xl mb-3">🔗</p>
          <h1 className="text-lg font-semibold mb-2">{notFound ? "Link not found" : "Unable to load the survey"}</h1>
          <p className="text-muted-foreground text-sm">{notFound
            ? "This survey link was not found. Please contact your manager to check the link."
            : "The survey could not be loaded. This does not mean your link is invalid. Please try again or contact your manager if it continues."}</p>
          {!notFound && <button className="mt-4 underline" onClick={() => void refetch()}>Try again</button>}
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
          <p className="text-muted-foreground text-sm">Your {label} has been submitted. Your manager will review your responses and follow up with you shortly.</p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 pb-24">
      {/* Sticky header */}
      <div className="bg-white border-b sticky top-0 z-10">
        <div className="max-w-2xl mx-auto px-4 py-4 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <ClipboardList className="w-5 h-5 text-indigo-500" />
            <span className="font-semibold text-sm">{label}</span>
          </div>
          <div className="flex items-center gap-3">
            {saveStatus === "saving" && <span className="text-xs text-muted-foreground flex items-center gap-1"><Loader2 className="w-3 h-3 animate-spin" /> Saving…</span>}
            {saveStatus === "saved" && <span className="text-xs text-emerald-600 flex items-center gap-1"><CheckCircle2 className="w-3 h-3" /> Saved</span>}
            <span className="text-xs text-muted-foreground">{answeredCount}/{total}</span>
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
            {isWellbeing
              ? "This short survey helps Unique Homecare understand how you're feeling at work. Your responses are confidential. Rate each statement and add any comments you'd like to share."
              : `Please take a moment to complete your ${label}. Answer each question honestly — your responses help us support you better and demonstrate our quality of care to CQC.`}
          </p>
          {!isWellbeing && (
            <p className="text-xs text-muted-foreground">Write your response in the box under each question. Your answers are saved automatically.</p>
          )}
          {isWellbeing && (
            <p className="text-xs text-muted-foreground">Rate each statement from 1 (Poor) to 4 (Very Good) and add any comments you'd like to share.</p>
          )}
        </div>

        {/* Sections */}
        {sections.map(section => (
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

                    {isWellbeing && (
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
                        <button
                          type="button"
                          onClick={() => setAnswer(q.key, "rating", ans.rating === 0 ? null : 0)}
                          className={cn(
                            "px-3 py-1.5 rounded-md text-sm font-medium border transition-colors",
                            ans.rating === 0 ? "bg-slate-500 text-white border-slate-500" : "border-border text-muted-foreground hover:bg-muted"
                          )}
                        >
                          N/A
                        </button>
                      </div>
                    )}

                    <Textarea
                      placeholder={isWellbeing ? "Any comments? (optional)" : "Your response…"}
                      className="min-h-[80px] resize-none text-sm"
                      value={ans.notes ?? ""}
                      onChange={e => setAnswer(q.key, "notes", e.target.value)}
                    />
                    <NarrativeAssist label={`${q.text}: ${isWellbeing ? "Comments" : "Your response"}`} value={ans.notes ?? ""} onApply={text => setAnswer(q.key, "notes", text)} access={{ kind: isWellbeing ? "wellbeing" : "staff", token }} />
                  </CardContent>
                </Card>
              );
            })}
          </div>
        ))}

        {/* Submit */}
        <div className="bg-white rounded-xl border p-5 space-y-3">
          <p className="text-sm text-muted-foreground">
            {isWellbeing
              ? "Once you submit, your manager will be able to see your responses and follow up with you in your next 1:1."
              : "Once you submit, your responses will be reviewed by your manager as part of your staff development record."}
          </p>
          <Button className="w-full" size="lg" onClick={handleSubmit} disabled={submit.isPending || answeredCount < total}>
            {submit.isPending ? <><Loader2 className="w-4 h-4 mr-2 animate-spin" /> Submitting…</> : `Submit ${label}`}
          </Button>
          {answeredCount < total && (
            <p className="text-xs text-center text-muted-foreground">{total - answeredCount} question{total - answeredCount !== 1 ? "s" : ""} still to {isWellbeing ? "rate" : "answer"}</p>
          )}
        </div>
      </div>
    </div>
  );
}
