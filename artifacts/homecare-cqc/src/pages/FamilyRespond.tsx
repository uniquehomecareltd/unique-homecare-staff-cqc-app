import { useState, useEffect } from "react";
import { useParams } from "wouter";
import { NarrativeAssist } from "@/components/NarrativeAssist";
import {
  useGetFamilySurveyByToken,
  getGetFamilySurveyByTokenQueryKey,
  useSubmitFamilySurvey,
} from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { CheckCircle2, Star } from "lucide-react";
import { cn } from "@/lib/utils";

const STAR_LABELS = ["", "Poor", "Below average", "Average", "Good", "Excellent"];

const QUESTIONS = [
  {
    key: "punctualityRating" as const,
    notesKey: "punctualityNotes" as const,
    label: "Punctuality & Reliability",
    description: "Did carers arrive on time and stay for the full visit?",
    options: [
      { value: 5, text: "Always on time — visits consistently started and ended as planned" },
      { value: 4, text: "Usually on time — very occasionally a few minutes early or late" },
      { value: 3, text: "Mostly reliable — some delays but we were always informed" },
      { value: 2, text: "Often late or short visits — timing was a regular concern" },
      { value: 1, text: "Frequently unreliable — visits were often missed or significantly late" },
    ],
  },
  {
    key: "kindnessRating" as const,
    notesKey: "kindnessNotes" as const,
    label: "Kindness & Compassion",
    description: "Did carers treat your family member with genuine warmth and kindness?",
    options: [
      { value: 5, text: "Exceptionally kind — carers clearly cared and built a lovely relationship" },
      { value: 4, text: "Very kind and warm — my family member always felt at ease" },
      { value: 3, text: "Generally kind — a pleasant and respectful manner" },
      { value: 2, text: "Sometimes seemed rushed or distracted — could be improved" },
      { value: 1, text: "Lacked warmth — interaction felt purely task-based" },
    ],
  },
  {
    key: "professionalismRating" as const,
    notesKey: "professionalismNotes" as const,
    label: "Professionalism",
    description: "Were carers well-presented, reliable and professional in their approach?",
    options: [
      { value: 5, text: "Highly professional — always smartly presented, prepared and reliable" },
      { value: 4, text: "Very professional — minor issues occasionally but consistently good" },
      { value: 3, text: "Mostly professional — generally well-presented and competent" },
      { value: 2, text: "Inconsistent — some carers were professional, others less so" },
      { value: 1, text: "Unprofessional — presentation or conduct was a concern" },
    ],
  },
  {
    key: "communicationRating" as const,
    notesKey: "communicationNotes" as const,
    label: "Communication",
    description: "Did the office keep you informed and respond promptly to your queries?",
    options: [
      { value: 5, text: "Excellent communication — always kept informed, queries answered quickly" },
      { value: 4, text: "Good communication — usually kept in the loop with timely responses" },
      { value: 3, text: "Reasonable — communication was adequate but could be more proactive" },
      { value: 2, text: "Needs improvement — sometimes hard to get a response or updates" },
      { value: 1, text: "Poor communication — frequently struggled to reach the office" },
    ],
  },
  {
    key: "careQualityRating" as const,
    notesKey: "careQualityNotes" as const,
    label: "Quality of Care",
    description: "Overall, how would you rate the quality of care delivered?",
    options: [
      { value: 5, text: "Outstanding — care exceeded our expectations in every way" },
      { value: 4, text: "Very good — consistently high quality with only minor areas to improve" },
      { value: 3, text: "Good — solid, reliable care that met our needs" },
      { value: 2, text: "Adequate but inconsistent — some visits were better than others" },
      { value: 1, text: "Below standard — care did not meet our expectations" },
    ],
  },
  {
    key: "respectedRating" as const,
    notesKey: "respectedNotes" as const,
    label: "Dignity & Respect",
    description: "Was your family member treated with dignity and were their wishes respected?",
    options: [
      { value: 5, text: "Always treated with full dignity — privacy and wishes were paramount" },
      { value: 4, text: "Very respectful — dignity was consistently maintained" },
      { value: 3, text: "Generally respectful — usually conscious of dignity and preferences" },
      { value: 2, text: "Sometimes overlooked — dignity or preferences were not always prioritised" },
      { value: 1, text: "Not adequately respected — raised concerns about dignity on more than one occasion" },
    ],
  },
] as const;

type RatingKey = typeof QUESTIONS[number]["key"];
type NotesKey = typeof QUESTIONS[number]["notesKey"];

type FormState = {
  respondentName: string;
  respondentRelationship: string;
  wouldRecommend: string;
  additionalComments: string;
  overallRating: number;
} & Record<RatingKey, number> & Record<NotesKey, string>;

const INITIAL_FORM: FormState = {
  respondentName: "",
  respondentRelationship: "",
  wouldRecommend: "",
  additionalComments: "",
  overallRating: 0,
  punctualityRating: 0,
  punctualityNotes: "",
  kindnessRating: 0,
  kindnessNotes: "",
  professionalismRating: 0,
  professionalismNotes: "",
  communicationRating: 0,
  communicationNotes: "",
  careQualityRating: 0,
  careQualityNotes: "",
  respectedRating: 0,
  respectedNotes: "",
};

function AnswerCards({ value, options, onChange }: {
  value: number;
  options: readonly { value: number; text: string }[];
  onChange: (v: number) => void;
}) {
  return (
    <div className="space-y-2">
      {options.map(opt => (
        <button
          key={opt.value}
          type="button"
          onClick={() => onChange(opt.value)}
          className={cn(
            "w-full text-left rounded-lg border-2 px-4 py-3 text-sm transition-all",
            value === opt.value
              ? "border-primary bg-primary/5 font-medium text-foreground"
              : "border-border bg-white hover:border-primary/40 text-muted-foreground hover:text-foreground"
          )}
        >
          <span className="flex items-start gap-3">
            <span className={cn(
              "mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border-2 transition-colors",
              value === opt.value ? "border-primary bg-primary" : "border-muted-foreground/40"
            )}>
              {value === opt.value && <span className="h-1.5 w-1.5 rounded-full bg-white" />}
            </span>
            <span className="flex-1">
              <span className="flex gap-1 mb-0.5">
                {Array.from({ length: 5 }).map((_, i) => (
                  <Star key={i} className={cn("w-3 h-3", i < opt.value ? "fill-amber-400 text-amber-400" : "text-muted-foreground/20")} />
                ))}
              </span>
              {opt.text}
            </span>
          </span>
        </button>
      ))}
    </div>
  );
}

function OverallStars({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  const [hovered, setHovered] = useState(0);
  return (
    <div className="flex items-center gap-2">
      <div className="flex gap-1">
        {[1, 2, 3, 4, 5].map(i => (
          <button
            key={i}
            type="button"
            onClick={() => onChange(i)}
            onMouseEnter={() => setHovered(i)}
            onMouseLeave={() => setHovered(0)}
            className="focus:outline-none"
            aria-label={`${i} star${i !== 1 ? "s" : ""}`}
          >
            <Star className={cn(
              "w-9 h-9 transition-colors",
              i <= (hovered || value) ? "fill-amber-400 text-amber-400" : "text-gray-200"
            )} />
          </button>
        ))}
      </div>
      {value > 0 && (
        <span className="text-sm font-medium text-muted-foreground">{STAR_LABELS[value]}</span>
      )}
    </div>
  );
}

export default function FamilyRespond() {
  const { token } = useParams<{ token: string }>();
  const { data: survey, isLoading, error } = useGetFamilySurveyByToken(token ?? "", {
    query: { enabled: !!token, queryKey: getGetFamilySurveyByTokenQueryKey(token ?? "") }
  });
  const submit = useSubmitFamilySurvey();

  const [submitted, setSubmitted] = useState(false);
  const [form, setForm] = useState<FormState>(INITIAL_FORM);

  useEffect(() => {
    if (survey?.status === "submitted") setSubmitted(true);
  }, [survey]);

  function setField<K extends keyof FormState>(key: K, val: FormState[K]) {
    setForm(f => ({ ...f, [key]: val }));
  }

  const handleSubmit = () => {
    if (!token) return;
    const payload = {
      respondentName: form.respondentName || undefined,
      respondentRelationship: form.respondentRelationship || undefined,
      wouldRecommend: form.wouldRecommend || undefined,
      additionalComments: form.additionalComments || undefined,
      overallRating: form.overallRating || undefined,
      punctualityRating: form.punctualityRating || undefined,
      punctualityNotes: form.punctualityNotes || undefined,
      kindnessRating: form.kindnessRating || undefined,
      kindnessNotes: form.kindnessNotes || undefined,
      professionalismRating: form.professionalismRating || undefined,
      professionalismNotes: form.professionalismNotes || undefined,
      communicationRating: form.communicationRating || undefined,
      communicationNotes: form.communicationNotes || undefined,
      careQualityRating: form.careQualityRating || undefined,
      careQualityNotes: form.careQualityNotes || undefined,
      respectedRating: form.respectedRating || undefined,
      respectedNotes: form.respectedNotes || undefined,
    };
    submit.mutate({ token, data: payload }, {
      onSuccess: () => setSubmitted(true),
      onError: (error) => {
        if (
          typeof error === "object" &&
          error !== null &&
          "status" in error &&
          error.status === 409
        ) {
          setSubmitted(true);
        }
      },
    });
  };

  const allRated = QUESTIONS.every(q => form[q.key] > 0);

  if (isLoading) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
        <div className="w-full max-w-xl space-y-4">
          <Skeleton className="h-10 w-48 mx-auto" />
          <Skeleton className="h-64 w-full" />
        </div>
      </div>
    );
  }

  if (!survey || error) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
        <div className="text-center">
          <h1 className="text-xl font-semibold mb-2">Survey not found</h1>
          <p className="text-muted-foreground">This feedback link is invalid or has expired.</p>
        </div>
      </div>
    );
  }

  if (submitted) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
        <div className="text-center max-w-sm">
          <div className="w-16 h-16 bg-emerald-100 rounded-full flex items-center justify-center mx-auto mb-4">
            <CheckCircle2 className="w-8 h-8 text-emerald-600" />
          </div>
          <h1 className="text-2xl font-bold mb-2">Thank you!</h1>
          <p className="text-muted-foreground">Your feedback has been submitted. We really appreciate you taking the time to share your experience with us.</p>
          <div className="mt-6 p-4 bg-white rounded-lg border text-sm text-left">
            <div className="flex justify-center mb-3">
              <img src="/unique-homecare-logo.png" alt="Unique Homecare" className="h-8 object-contain" />
            </div>
            <p className="text-muted-foreground text-center text-xs">Caring for your family member with compassion and professionalism.</p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 py-8 px-4">
      <div className="max-w-xl mx-auto space-y-5 pb-10">

        {/* Header */}
        <div className="bg-white rounded-xl border p-5 text-center space-y-2 shadow-sm">
          <img src="/unique-homecare-logo.png" alt="Unique Homecare" className="h-9 object-contain mx-auto mb-3" />
          <h1 className="text-xl font-bold">Care Feedback</h1>
          <p className="text-muted-foreground text-sm">
            Thank you for taking the time to share your experience of care with Unique Homecare.
          </p>
          <p className="text-xs text-muted-foreground">Takes around 3–4 minutes. Your responses help us improve our service.</p>
        </div>

        {/* About you */}
        <Card>
          <CardContent className="p-5 space-y-4">
            <h2 className="font-semibold text-sm uppercase tracking-wide text-muted-foreground">About you</h2>
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label>Your name</Label>
                <Input
                  placeholder="e.g. David Thompson"
                  value={form.respondentName}
                  onChange={e => setField("respondentName", e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label>Relationship</Label>
                <Input
                  placeholder="e.g. Son, Daughter"
                  value={form.respondentRelationship}
                  onChange={e => setField("respondentRelationship", e.target.value)}
                />
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Questions */}
        <div className="space-y-1.5">
          <h2 className="font-semibold text-base px-1">Please rate each area of care</h2>
          <p className="text-sm text-muted-foreground px-1 pb-2">Select the answer that best describes your experience, then add any comments below it.</p>

          {QUESTIONS.map((q, idx) => (
            <Card key={q.key} className={cn(
              "border-2 transition-colors",
              form[q.key] > 0 ? "border-primary/30" : "border-border"
            )}>
              <CardContent className="p-5 space-y-4">
                <div>
                  <div className="flex items-center gap-2 mb-1">
                    <span className="text-xs font-semibold text-muted-foreground bg-muted rounded-full w-5 h-5 flex items-center justify-center shrink-0">{idx + 1}</span>
                    <h3 className="font-semibold text-base">{q.label}</h3>
                    {form[q.key] > 0 && <CheckCircle2 className="w-4 h-4 text-primary ml-auto shrink-0" />}
                  </div>
                  <p className="text-sm text-muted-foreground pl-7">{q.description}</p>
                </div>

                <AnswerCards
                  value={form[q.key]}
                  options={q.options}
                  onChange={v => setField(q.key, v)}
                />

                <div className="space-y-1.5">
                  <Label className="text-xs text-muted-foreground">Additional comments for this area <span className="font-normal">(optional)</span></Label>
                  <Textarea
                    placeholder="Anything specific you'd like to mention about this area…"
                    className="min-h-[70px] resize-y text-sm"
                    value={form[q.notesKey]}
                    onChange={e => setField(q.notesKey, e.target.value)}
                  />
                  <NarrativeAssist label={`${q.label}: Additional comments for this area`} value={form[q.notesKey]} onApply={text => setField(q.notesKey, text)} access={{ kind: "family", token: token ?? "" }} />
                </div>
              </CardContent>
            </Card>
          ))}
        </div>

        {/* Overall rating */}
        <Card className="border-2 border-amber-200 bg-amber-50/30">
          <CardContent className="p-5 space-y-4">
            <div>
              <h3 className="font-semibold text-base mb-1">Overall experience</h3>
              <p className="text-sm text-muted-foreground">Taking everything into account, how would you rate the overall service?</p>
            </div>
            <OverallStars value={form.overallRating} onChange={v => setField("overallRating", v)} />
          </CardContent>
        </Card>

        {/* Would recommend + free text */}
        <Card>
          <CardContent className="p-5 space-y-4">
            <div className="space-y-1.5">
              <Label>Would you recommend Unique Homecare to others?</Label>
              <Select value={form.wouldRecommend} onValueChange={val => setField("wouldRecommend", val)}>
                <SelectTrigger><SelectValue placeholder="Select an option" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="Definitely yes">Definitely yes</SelectItem>
                  <SelectItem value="Probably yes">Probably yes</SelectItem>
                  <SelectItem value="Not sure">Not sure</SelectItem>
                  <SelectItem value="Probably not">Probably not</SelectItem>
                  <SelectItem value="Definitely not">Definitely not</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>Any other comments? <span className="text-muted-foreground font-normal">(optional)</span></Label>
              <Textarea
                placeholder="Tell us anything else about your experience — what we do well, what we could improve…"
                className="min-h-[100px]"
                value={form.additionalComments}
                onChange={e => setField("additionalComments", e.target.value)}
              />
              <NarrativeAssist label="Any other comments?" value={form.additionalComments} onApply={text => setField("additionalComments", text)} access={{ kind: "family", token: token ?? "" }} />
            </div>
          </CardContent>
        </Card>

        <Button
          className="w-full h-12 text-base"
          onClick={handleSubmit}
          disabled={!allRated || submit.isPending}
        >
          {submit.isPending ? "Submitting…" : "Submit Feedback"}
        </Button>

        {!allRated && (
          <p className="text-xs text-center text-amber-600 font-medium">Please select an answer for all 6 areas before submitting.</p>
        )}

        <p className="text-xs text-center text-muted-foreground pb-4">Your response is confidential and used only for service improvement.</p>
      </div>
    </div>
  );
}
