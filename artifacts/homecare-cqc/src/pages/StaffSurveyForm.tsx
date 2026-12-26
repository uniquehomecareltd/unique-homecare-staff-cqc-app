import { useState, useEffect, useRef } from "react";
import { useParams, Link, useLocation } from "wouter";
import { NarrativeAssist } from "@/components/NarrativeAssist";
import {
  useGetStaffSurvey,
  useUpdateStaffSurvey,
  useSaveStaffSurveyAnswers,
  getGetStaffSurveyQueryKey,
} from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Progress } from "@/components/ui/progress";
import { ArrowLeft, Save, Loader2, CheckCircle2 } from "lucide-react";
import { useToast } from "@/hooks/use-toast";

// ─── CQC-aligned holistic staff supervision questions ───────────────────────
const SECTIONS = [
  {
    key: "safe",
    label: "Safe",
    description: "How staff practise safely and manage risk",
    color: "bg-rose-50 border-rose-200 dark:bg-rose-950/20",
    labelColor: "text-rose-700",
    questions: [
      { key: "safe_1", text: "How do you ensure you always follow infection control procedures, including correct PPE use?" },
      { key: "safe_2", text: "What would you do if you identified a safeguarding concern during a visit?" },
      { key: "safe_3", text: "How do you manage medicines safely and what do you do if you make or notice an error?" },
      { key: "safe_4", text: "How do you identify and respond to a change in a service user's condition?" },
      { key: "safe_5", text: "Do you feel safe working alone, and are you aware of the lone-working procedures?" },
    ],
  },
  {
    key: "effective",
    label: "Effective",
    description: "Competence, training and outcomes",
    color: "bg-blue-50 border-blue-200 dark:bg-blue-950/20",
    labelColor: "text-blue-700",
    questions: [
      { key: "eff_1", text: "Which training have you completed recently, and how has it helped you in your role?" },
      { key: "eff_2", text: "Are there any areas where you feel you would benefit from additional training or support?" },
      { key: "eff_3", text: "How do you ensure you follow care plans accurately and achieve the outcomes set for each individual?" },
      { key: "eff_4", text: "How do you record your visits, and what do you do if the care plan needs updating?" },
      { key: "eff_5", text: "How do you promote healthy eating and hydration during your visits?" },
    ],
  },
  {
    key: "caring",
    label: "Caring",
    description: "Compassion, dignity and relationships",
    color: "bg-pink-50 border-pink-200 dark:bg-pink-950/20",
    labelColor: "text-pink-700",
    questions: [
      { key: "care_1", text: "How do you ensure service users feel listened to and their wishes are respected during every visit?" },
      { key: "care_2", text: "Describe how you protect the dignity and privacy of service users, particularly during personal care." },
      { key: "care_3", text: "How do you support the emotional wellbeing of service users who may be lonely or anxious?" },
      { key: "care_4", text: "How do you involve service users in making decisions about their own care?" },
    ],
  },
  {
    key: "responsive",
    label: "Responsive",
    description: "Person-centred care and flexibility",
    color: "bg-amber-50 border-amber-200 dark:bg-amber-950/20",
    labelColor: "text-amber-700",
    questions: [
      { key: "resp_1", text: "How do you adapt your approach to meet the individual preferences and routines of each service user?" },
      { key: "resp_2", text: "What do you do if a service user or family member raises a concern or complaint with you?" },
      { key: "resp_3", text: "How do you ensure that cultural, religious and lifestyle preferences are respected during care delivery?" },
      { key: "resp_4", text: "Can you describe a time when you had to respond to an unexpected change in a service user's needs?" },
    ],
  },
  {
    key: "well_led",
    label: "Well-led",
    description: "Engagement, values and development",
    color: "bg-purple-50 border-purple-200 dark:bg-purple-950/20",
    labelColor: "text-purple-700",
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

// ─── Staff Wellbeing Survey — KLOE Well-Led & NICE PH22 aligned ──────────────
const WB_SECTIONS = [
  {
    key: "wb_emotional",
    label: "Emotional & Psychological Wellbeing",
    description: "Stress, anxiety, resilience and mental health at work (NICE PH22 / CQC W4)",
    color: "bg-purple-50 border-purple-200 dark:bg-purple-950/20",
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
    description: "Manageability of workload, scheduling and rest (NICE PH22 / CQC W2)",
    color: "bg-amber-50 border-amber-200 dark:bg-amber-950/20",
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
    description: "Physical wellbeing, lone working and environmental safety (CQC S / NICE NG13)",
    color: "bg-rose-50 border-rose-200 dark:bg-rose-950/20",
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
    description: "Management support, peer relationships and feeling valued (CQC W4 / NICE PH22)",
    color: "bg-sky-50 border-sky-200 dark:bg-sky-950/20",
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
    description: "Meaning, development and career progression (CQC W2 / NICE PH22)",
    color: "bg-emerald-50 border-emerald-200 dark:bg-emerald-950/20",
    labelColor: "text-emerald-700",
    questions: [
      { key: "wb_m1", text: "How meaningful do you find your work, and do you feel you are making a positive difference to the people you support?" },
      { key: "wb_m2", text: "Are you satisfied with the training and development opportunities available to you?" },
      { key: "wb_m3", text: "Is there anything the organisation could do to better support your wellbeing at work?" },
    ],
  },
] as const;

const ALL_QUESTIONS = SECTIONS.flatMap(s => s.questions.map(q => ({ ...q, section: s.key })));
const TOTAL = ALL_QUESTIONS.length;

const WB_ALL_QUESTIONS = WB_SECTIONS.flatMap(s => s.questions.map(q => ({ ...q, section: s.key })));
const WB_TOTAL = WB_ALL_QUESTIONS.length;

// ─── Management Development Review — CQC Well-Led & Effective aligned ─────────
const MGMT_SECTIONS = [
  {
    key: "mgmt_leadership",
    label: "Leadership & Direction",
    description: "Vision, values, decision-making and leading by example (CQC W1/W2)",
    color: "bg-purple-50 border-purple-200 dark:bg-purple-950/20",
    labelColor: "text-purple-700",
    questions: [
      { key: "mgmt_l1", text: "How do you model and promote the values and culture of Unique Homecare in your day-to-day leadership?" },
      { key: "mgmt_l2", text: "How do you ensure the team has a clear understanding of priorities and direction at any given time?" },
      { key: "mgmt_l3", text: "How confident are you in making decisions independently, and when do you escalate?" },
      { key: "mgmt_l4", text: "How do you manage competing demands and ensure the right things get done first?" },
      { key: "mgmt_l5", text: "How do you respond when a decision you made didn't produce the outcome you expected?" },
    ],
  },
  {
    key: "mgmt_governance",
    label: "Governance & Compliance",
    description: "Oversight of quality, audits, CQC compliance and record-keeping (CQC W2/W3)",
    color: "bg-blue-50 border-blue-200 dark:bg-blue-950/20",
    labelColor: "text-blue-700",
    questions: [
      { key: "mgmt_g1", text: "How do you monitor that policies, procedures and care standards are being followed consistently?" },
      { key: "mgmt_g2", text: "How do you use audits, spot-checks or data to identify quality issues and drive improvement?" },
      { key: "mgmt_g3", text: "How confident are you in the organisation's readiness for a CQC inspection right now — and what needs strengthening?" },
      { key: "mgmt_g4", text: "How do you ensure records, documentation and reporting are accurate and up to date?" },
      { key: "mgmt_g5", text: "How do you ensure incidents and near misses are reported, investigated and learned from?" },
    ],
  },
  {
    key: "mgmt_people",
    label: "People Management",
    description: "Supervision, recruitment, performance and staff wellbeing (CQC W4/S3)",
    color: "bg-rose-50 border-rose-200 dark:bg-rose-950/20",
    labelColor: "text-rose-700",
    questions: [
      { key: "mgmt_p1", text: "How do you ensure staff feel supported and are receiving regular, meaningful supervision?" },
      { key: "mgmt_p2", text: "How do you identify and act on development needs or performance concerns in your team?" },
      { key: "mgmt_p3", text: "How do you manage safer recruitment and ensure all pre-employment checks are completed and recorded?" },
      { key: "mgmt_p4", text: "How do you handle staff absence, lateness or conduct issues in a fair and consistent way?" },
      { key: "mgmt_p5", text: "What are you doing to support the wellbeing of your admin team and prevent burnout?" },
    ],
  },
  {
    key: "mgmt_communication",
    label: "Communication & Stakeholder Engagement",
    description: "Families, professionals, team communication and complaints (CQC R2/W3)",
    color: "bg-amber-50 border-amber-200 dark:bg-amber-950/20",
    labelColor: "text-amber-700",
    questions: [
      { key: "mgmt_c1", text: "How do you ensure families and service users are kept informed and involved in decisions about care?" },
      { key: "mgmt_c2", text: "How do you manage complaints and concerns from service users or families — and ensure lessons are learned?" },
      { key: "mgmt_c3", text: "How do you ensure communication between admin, care staff and external professionals is timely and effective?" },
      { key: "mgmt_c4", text: "How do you make sure important information reaches the whole team consistently?" },
    ],
  },
  {
    key: "mgmt_improvement",
    label: "Service Improvement & Learning",
    description: "Identifying improvements, innovation and professional development (CQC W4/E2)",
    color: "bg-emerald-50 border-emerald-200 dark:bg-emerald-950/20",
    labelColor: "text-emerald-700",
    questions: [
      { key: "mgmt_i1", text: "What service improvements have you led or contributed to recently, and what impact did they have?" },
      { key: "mgmt_i2", text: "What training or development have you completed in the last 12 months, and what would you like to do next?" },
      { key: "mgmt_i3", text: "How do you stay up to date with changes in CQC regulation, sector guidance or best practice?" },
      { key: "mgmt_i4", text: "Where do you see your management role developing over the next year — and what support do you need?" },
    ],
  },
] as const;

const MGMT_ALL_QUESTIONS = MGMT_SECTIONS.flatMap(s => s.questions.map(q => ({ ...q, section: s.key })));
const MGMT_TOTAL = MGMT_ALL_QUESTIONS.length;

const SURVEY_TYPE_LABELS: Record<string, string> = {
  supervision: "Supervision",
  appraisal: "Annual Appraisal",
  return_to_work: "Return to Work",
  wellbeing: "Wellbeing Survey",
  management: "Management Review",
};

function getActiveQuestions(surveyType: string) {
  if (surveyType === "wellbeing") return { sections: WB_SECTIONS, allQuestions: WB_ALL_QUESTIONS, total: WB_TOTAL };
  if (surveyType === "management") return { sections: MGMT_SECTIONS, allQuestions: MGMT_ALL_QUESTIONS, total: MGMT_TOTAL };
  return { sections: SECTIONS, allQuestions: ALL_QUESTIONS, total: TOTAL };
}

type AnswerMap = Record<string, { rating?: number | null; notes?: string }>;

function RatingBar({ value, onChange, showNA }: { value?: number | null; onChange: (v: number | null) => void; showNA?: boolean }) {
  const options = [
    { v: 1, label: "Developing", color: "bg-rose-500 text-white border-rose-500" },
    { v: 2, label: "Progressing", color: "bg-amber-500 text-white border-amber-500" },
    { v: 3, label: "Meeting", color: "bg-blue-500 text-white border-blue-500" },
    { v: 4, label: "Exceeding", color: "bg-emerald-500 text-white border-emerald-500" },
  ];
  return (
    <div className="flex flex-wrap gap-2">
      {options.map(opt => (
        <button
          key={opt.v}
          type="button"
          onClick={() => onChange(value === opt.v ? null : opt.v)}
          className={`px-3 py-1.5 rounded-md text-sm font-medium border transition-colors ${value === opt.v ? opt.color : "border-border text-muted-foreground hover:bg-muted"}`}
        >
          {opt.label}
        </button>
      ))}
      {showNA && (
        <button
          type="button"
          onClick={() => onChange(value === 0 ? null : 0)}
          className={`px-3 py-1.5 rounded-md text-sm font-medium border transition-colors ${value === 0 ? "bg-slate-500 text-white border-slate-500" : "border-border text-muted-foreground hover:bg-muted"}`}
        >
          N/A
        </button>
      )}
    </div>
  );
}

export default function StaffSurveyForm() {
  const { id } = useParams<{ id: string }>();
  const qId = Number(id);
  const [, setLocation] = useLocation();
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const { data: survey, isLoading } = useGetStaffSurvey(qId, {
    query: { enabled: !!qId, queryKey: getGetStaffSurveyQueryKey(qId) }
  });

  const updateSurvey = useUpdateStaffSurvey();
  const saveAnswers = useSaveStaffSurveyAnswers();

  const [answers, setAnswers] = useState<AnswerMap>({});
  const [overallNotes, setOverallNotes] = useState("");
  const [agreedActions, setAgreedActions] = useState("");
  const [nextReviewDate, setNextReviewDate] = useState("");
  const [saveStatus, setSaveStatus] = useState<"idle" | "saving" | "saved">("idle");
  const initRef = useRef<number | null>(null);
  const lastSavedRef = useRef("");
  const timerRef = useRef<NodeJS.Timeout | undefined>(undefined);
  const mutateRef = useRef(saveAnswers.mutate);
  mutateRef.current = saveAnswers.mutate;

  useEffect(() => {
    if (survey && initRef.current !== qId) {
      initRef.current = qId;
      setOverallNotes(survey.overallNotes ?? "");
      setAgreedActions(survey.agreedActions ?? "");
      setNextReviewDate(survey.nextReviewDate ?? "");
      const map: AnswerMap = {};
      survey.answers?.forEach(a => { map[a.questionKey] = { rating: a.rating, notes: a.notes ?? "" }; });
      setAnswers(map);
      lastSavedRef.current = JSON.stringify(map);
    }
  }, [survey, qId]);

  // Auto-save answers on change
  useEffect(() => {
    if (initRef.current !== qId) return;
    const json = JSON.stringify(answers);
    if (json === lastSavedRef.current) return;
    setSaveStatus("saving");
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      const { allQuestions } = getActiveQuestions(survey?.surveyType ?? "supervision");
      const payload = allQuestions.map(q => ({
        section: q.section,
        questionKey: q.key,
        rating: answers[q.key]?.rating ?? null,
        notes: answers[q.key]?.notes ?? null,
      }));
      mutateRef.current({ id: qId, data: { answers: payload } }, {
        onSuccess: () => {
          setSaveStatus("saved");
          lastSavedRef.current = json;
          queryClient.invalidateQueries({ queryKey: getGetStaffSurveyQueryKey(qId) });
          setTimeout(() => setSaveStatus(s => s === "saved" ? "idle" : s), 2000);
        },
        onError: () => { setSaveStatus("idle"); toast({ title: "Auto-save failed", variant: "destructive" }); },
      });
    }, 1500);
    return () => { if (timerRef.current) clearTimeout(timerRef.current); };
  }, [answers, qId, queryClient, toast]);

  const setAnswer = (key: string, field: "rating" | "notes", val: number | string | null) => {
    setAnswers(prev => ({ ...prev, [key]: { ...prev[key], [field]: val } }));
  };

  const handleSave = (status: string) => {
    updateSurvey.mutate(
      { id: qId, data: { status, overallNotes: overallNotes || null, agreedActions: agreedActions || null, nextReviewDate: nextReviewDate || null } },
      {
        onSuccess: () => {
          queryClient.invalidateQueries({ queryKey: getGetStaffSurveyQueryKey(qId) });
          toast({ title: status === "complete" ? "Survey completed" : "Draft saved" });
          if (status === "complete") setLocation("/staff-surveys");
        },
      }
    );
  };

  if (isLoading || !survey) {
    return (
      <div className="space-y-6 max-w-3xl mx-auto">
        <Skeleton className="h-8 w-32" />
        <Skeleton className="h-40 w-full" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  const { sections: activeSections, allQuestions: activeAllQuestions, total: activeTotal } = getActiveQuestions(survey.surveyType);
  const isWellbeing = survey.surveyType === "wellbeing";

  const answeredCount = activeAllQuestions.filter(q => answers[q.key]?.rating != null).length;
  const progress = Math.round((answeredCount / activeTotal) * 100);

  return (
    <div className="space-y-6 pb-28 max-w-3xl mx-auto">
      {/* Header */}
      <div className="flex items-center justify-between">
        <Link href="/staff-surveys">
          <Button variant="ghost" className="pl-0 text-muted-foreground hover:text-foreground">
            <ArrowLeft className="w-4 h-4 mr-2" /> Back
          </Button>
        </Link>
        <div className="flex items-center gap-2 text-sm">
          {saveStatus === "saving" && <span className="text-muted-foreground flex items-center gap-1"><Loader2 className="w-3 h-3 animate-spin" /> Saving...</span>}
          {saveStatus === "saved" && <span className="text-emerald-600 flex items-center gap-1"><CheckCircle2 className="w-3 h-3" /> Saved</span>}
        </div>
      </div>

      {/* Summary card */}
      <Card>
        <CardContent className="p-6 space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-xl font-bold">{survey.staffName}</h1>
            {survey.staffRole && <span className="text-muted-foreground text-sm">{survey.staffRole}</span>}
            <Badge variant="outline">{SURVEY_TYPE_LABELS[survey.surveyType] ?? survey.surveyType}</Badge>
            <Badge variant={survey.status === "complete" ? "secondary" : "outline"} className={survey.status === "complete" ? "bg-emerald-100 text-emerald-800 border-0" : "text-amber-700 bg-amber-50 border-amber-200"}>
              {survey.status === "complete" ? "Completed" : "Draft"}
            </Badge>
          </div>
          {survey.supervisorName && <p className="text-sm text-muted-foreground">Supervisor: <span className="font-medium text-foreground">{survey.supervisorName}</span></p>}
          <div className="space-y-1.5">
            <div className="flex justify-between text-sm">
              <span className="text-muted-foreground">Progress</span>
              <span className="font-medium">{answeredCount} / {activeTotal} questions rated</span>
            </div>
            <Progress value={progress} className="h-2" />
          </div>
        </CardContent>
      </Card>

      {/* Section cards */}
      {activeSections.map(section => (
        <div key={section.key} className="space-y-3">
          <div className={`rounded-lg border p-4 ${section.color}`}>
            <h2 className={`font-semibold text-base ${section.labelColor}`}>{section.label}</h2>
            <p className="text-sm text-muted-foreground">{section.description}</p>
          </div>
          {section.questions.map((q, idx) => {
            const ans = answers[q.key] ?? {};
            return (
              <Card key={q.key} className="border-border/60">
                <CardContent className="p-5 space-y-3">
                  <p className="font-medium leading-relaxed">
                    <span className="text-muted-foreground font-normal mr-2">{idx + 1}.</span>
                    {q.text}
                  </p>
                  <div className="space-y-1">
                    <Label className="text-xs text-muted-foreground uppercase tracking-wide">Rating</Label>
                    <RatingBar value={ans.rating} onChange={v => setAnswer(q.key, "rating", v)} showNA />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs text-muted-foreground uppercase tracking-wide">Notes / Discussion points</Label>
                    <Textarea
                      placeholder="Record the staff member's response and any relevant discussion..."
                      className="min-h-[80px] resize-y text-sm"
                      value={ans.notes ?? ""}
                      onChange={e => setAnswer(q.key, "notes", e.target.value)}
                    />
                    <NarrativeAssist label={`${q.text}: Notes / Discussion points`} value={ans.notes ?? ""} onApply={text => setAnswer(q.key, "notes", text)} />
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      ))}

      {/* Overall section */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Overall Summary & Actions</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-2">
            <Label>Overall supervisor notes</Label>
            <Textarea placeholder="Overall observations, strengths, concerns..." className="min-h-[100px]" value={overallNotes} onChange={e => setOverallNotes(e.target.value)} />
            <NarrativeAssist label="Overall supervisor notes" value={overallNotes} onApply={setOverallNotes} />
          </div>
          <div className="space-y-2">
            <Label>Agreed development actions</Label>
            <Textarea placeholder="Actions agreed with the staff member..." className="min-h-[80px]" value={agreedActions} onChange={e => setAgreedActions(e.target.value)} />
            <NarrativeAssist label="Agreed development actions" value={agreedActions} onApply={setAgreedActions} />
          </div>
          <div className="space-y-2">
            <Label>Next review date</Label>
            <input
              type="date"
              className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background file:border-0 file:bg-transparent file:text-sm file:font-medium placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50 max-w-xs"
              value={nextReviewDate}
              onChange={e => setNextReviewDate(e.target.value)}
            />
          </div>
        </CardContent>
      </Card>

      {/* Sticky footer */}
      <div className="fixed bottom-0 left-64 right-0 p-4 bg-background/90 backdrop-blur-md border-t flex justify-end gap-3 z-10">
        <Button variant="outline" onClick={() => handleSave("draft")} disabled={updateSurvey.isPending}>
          Save Draft
        </Button>
        <Button onClick={() => handleSave("complete")} disabled={updateSurvey.isPending}>
          <Save className="w-4 h-4 mr-2" /> Save & Mark Complete
        </Button>
      </div>
    </div>
  );
}
