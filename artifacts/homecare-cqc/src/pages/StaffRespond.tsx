import { useState, useEffect, useRef } from "react";
import { useParams } from "wouter";
import { NarrativeAssist } from "@/components/NarrativeAssist";
import {
  useGetPublicQuestionnaire,
  getGetPublicQuestionnaireQueryKey,
  useSavePublicQuestionnaireAnswers,
} from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Progress } from "@/components/ui/progress";
import { CheckCircle2, Loader2, ChevronDown, ChevronUp, ClipboardCheck } from "lucide-react";
import { cn } from "@/lib/utils";
import type { AnswerInput } from "@workspace/api-client-react";

type AnswerOption = { level: string; text: string; evidencePrompt?: string };

const LEVEL_CONFIG: Record<string, { label: string; icon: string; border: string; selectedBg: string; selectedText: string; dot: string }> = {
  fully_met: {
    label: "Fully Met",
    icon: "✅",
    border: "border-emerald-200 hover:border-emerald-400",
    selectedBg: "bg-emerald-50 border-emerald-500",
    selectedText: "text-emerald-800",
    dot: "bg-emerald-500",
  },
  partially_met: {
    label: "Partially Met",
    icon: "⚠️",
    border: "border-amber-200 hover:border-amber-400",
    selectedBg: "bg-amber-50 border-amber-500",
    selectedText: "text-amber-800",
    dot: "bg-amber-500",
  },
  not_met: {
    label: "Not Met",
    icon: "❌",
    border: "border-rose-200 hover:border-rose-400",
    selectedBg: "bg-rose-50 border-rose-500",
    selectedText: "text-rose-800",
    dot: "bg-rose-500",
  },
  not_applicable: {
    label: "Not Applicable",
    icon: "—",
    border: "border-slate-200 hover:border-slate-400",
    selectedBg: "bg-slate-50 border-slate-400",
    selectedText: "text-slate-600",
    dot: "bg-slate-400",
  },
};

function parseOptions(optionsJson: string | null | undefined): AnswerOption[] {
  if (!optionsJson) return [];
  try { return JSON.parse(optionsJson); } catch { return []; }
}

export default function StaffRespond() {
  const { token } = useParams<{ token: string }>();

  const { data: qData, isLoading, isError } = useGetPublicQuestionnaire(token, {
    query: { enabled: !!token, queryKey: getGetPublicQuestionnaireQueryKey(token) },
  });
  const saveAnswers = useSavePublicQuestionnaireAnswers();

  const [answers, setAnswers] = useState<Record<number, AnswerInput>>({});
  const [staffName, setStaffName] = useState("");
  const [expandedNotes, setExpandedNotes] = useState<Record<number, boolean>>({});
  const [saveStatus, setSaveStatus] = useState<"idle" | "saving" | "saved">("idle");
  const [submitted, setSubmitted] = useState(false);

  const initializedRef = useRef(false);
  const lastSavedRef = useRef("");
  const saveTimeoutRef = useRef<NodeJS.Timeout | undefined>(undefined);
  const mutateFnRef = useRef(saveAnswers.mutate);
  mutateFnRef.current = saveAnswers.mutate;

  useEffect(() => {
    if (qData && !initializedRef.current) {
      initializedRef.current = true;
      const init: Record<number, AnswerInput> = {};
      qData.answers?.forEach(a => {
        init[a.questionId] = { questionId: a.questionId, response: a.response, evidenceNotes: a.evidenceNotes, actionsRequired: a.actionsRequired };
      });
      setAnswers(init);
      lastSavedRef.current = JSON.stringify(init);
      if (qData.completedBy) setStaffName(qData.completedBy);
    }
  }, [qData]);

  // Auto-save debounced
  useEffect(() => {
    if (!initializedRef.current) return;
    const json = JSON.stringify(answers);
    if (json === lastSavedRef.current) return;
    setSaveStatus("saving");
    if (saveTimeoutRef.current) clearTimeout(saveTimeoutRef.current);
    saveTimeoutRef.current = setTimeout(() => {
      mutateFnRef.current(
        { token, data: { answers: Object.values(answers) } },
        {
          onSuccess: () => {
            setSaveStatus("saved");
            lastSavedRef.current = json;
            setTimeout(() => setSaveStatus("idle"), 2000);
          },
          onError: () => setSaveStatus("idle"),
        }
      );
    }, 1500);
    return () => { if (saveTimeoutRef.current) clearTimeout(saveTimeoutRef.current); };
  }, [answers, token]);

  const handleOptionSelect = (questionId: number, option: AnswerOption) => {
    const current = answers[questionId];
    const alreadySelected = current?.response === option.level;
    setAnswers(prev => ({
      ...prev,
      [questionId]: {
        ...prev[questionId],
        questionId,
        response: alreadySelected ? "" : option.level,
        evidenceNotes: alreadySelected
          ? (prev[questionId]?.evidenceNotes || "")
          : (prev[questionId]?.evidenceNotes || option.evidencePrompt || ""),
      },
    }));
    if (!alreadySelected && option.level !== "not_applicable") {
      setExpandedNotes(prev => ({ ...prev, [questionId]: true }));
    }
  };

  const handleFieldChange = (questionId: number, field: keyof AnswerInput, value: string) => {
    setAnswers(prev => ({ ...prev, [questionId]: { ...prev[questionId], questionId, [field]: value } }));
  };

  const handleSubmit = () => {
    const answersArray = Object.values(answers);
    saveAnswers.mutate(
      { token, data: { answers: answersArray } },
      { onSuccess: () => setSubmitted(true) }
    );
  };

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

  if (isError || !qData) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6 text-center">
        <div>
          <div className="text-4xl mb-4">🔗</div>
          <h2 className="text-xl font-semibold mb-2">Link not found</h2>
          <p className="text-muted-foreground">This questionnaire link is invalid or has expired. Please ask your manager for a new link.</p>
        </div>
      </div>
    );
  }

  if (submitted) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6 text-center">
        <div className="max-w-md">
          <div className="w-16 h-16 rounded-full bg-emerald-100 flex items-center justify-center mx-auto mb-4">
            <CheckCircle2 className="w-8 h-8 text-emerald-600" />
          </div>
          <h2 className="text-2xl font-bold mb-2">Thank you{staffName ? `, ${staffName}` : ""}!</h2>
          <p className="text-muted-foreground">Your self-assessment has been submitted. Your manager will review your responses.</p>
        </div>
      </div>
    );
  }

  const questions = qData.questions?.sort((a, b) => a.sortOrder - b.sortOrder) || [];
  const answeredCount = Object.values(answers).filter(a => a.response).length;
  const progress = Math.round((answeredCount / (questions.length || 1)) * 100);

  return (
    <div className="min-h-screen bg-slate-50">
      {/* Header */}
      <div className="bg-white border-b sticky top-0 z-10 shadow-sm">
        <div className="max-w-2xl mx-auto px-4 py-4 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <img src="/unique-homecare-logo.png" alt="Unique Homecare" className="h-8 w-auto object-contain" />
          </div>
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            {saveStatus === "saving" && <span className="flex items-center gap-1"><Loader2 className="w-3 h-3 animate-spin" /> Saving…</span>}
            {saveStatus === "saved" && <span className="flex items-center gap-1 text-emerald-600"><CheckCircle2 className="w-3 h-3" /> Saved</span>}
          </div>
        </div>
      </div>

      <div className="max-w-2xl mx-auto px-4 py-6 space-y-5 pb-32">
        {/* KLOE info */}
        <div className="bg-white rounded-xl border p-5 shadow-sm">
          <div className="flex items-center gap-2 mb-2">
            <span className="inline-flex items-center rounded-md bg-primary/10 text-primary text-xs font-mono font-semibold px-2.5 py-0.5">{qData.kloeCode}</span>
            <span className="text-xs text-muted-foreground font-medium">{qData.kloeDomainName}</span>
          </div>
          <h1 className="text-lg font-bold text-foreground leading-snug mb-4">{qData.kloeQuestion}</h1>

          <div className="space-y-2 mb-4">
            <Label className="text-sm">Your name</Label>
            <input
              type="text"
              placeholder="Enter your full name"
              value={staffName}
              onChange={e => setStaffName(e.target.value)}
              className="w-full border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary/40"
            />
          </div>

          <div className="space-y-1.5">
            <div className="flex justify-between text-xs text-muted-foreground">
              <span>Progress</span>
              <span>{answeredCount} of {questions.length} answered</span>
            </div>
            <Progress value={progress} className="h-2" />
          </div>
        </div>

        {/* Questions */}
        {questions.map((q, idx) => {
          const ans = answers[q.id] || { questionId: q.id };
          const options = parseOptions(q.optionsJson);
          const selectedLevel = ans.response || "";
          const selectedOption = options.find(o => o.level === selectedLevel);
          const isNotesOpen = expandedNotes[q.id];
          const hasNotes = !!(ans.evidenceNotes || ans.actionsRequired);

          return (
            <Card key={q.id} className={cn(
              "overflow-hidden border transition-all",
              selectedLevel ? "shadow-sm" : "border-border/60"
            )}>
              <CardContent className="p-0">
                {/* Question */}
                <div className="p-4 pb-3">
                  <div className="flex gap-3">
                    <span className="flex-shrink-0 w-6 h-6 rounded-full bg-muted text-muted-foreground text-xs font-medium flex items-center justify-center mt-0.5">
                      {selectedLevel ? (
                        <span className={cn("w-2 h-2 rounded-full", LEVEL_CONFIG[selectedLevel]?.dot || "bg-primary")} />
                      ) : idx + 1}
                    </span>
                    <div>
                      <p className="text-sm font-semibold leading-relaxed">{q.questionText}</p>
                      {q.helpText && <p className="text-xs text-muted-foreground mt-1 italic">{q.helpText}</p>}
                    </div>
                  </div>
                </div>

                {/* Options */}
                <div className="px-4 pb-4 space-y-2">
                  {options.length > 0 ? options.map(opt => {
                    const cfg = LEVEL_CONFIG[opt.level] || LEVEL_CONFIG.not_applicable;
                    const isSelected = selectedLevel === opt.level;
                    return (
                      <button
                        key={opt.level}
                        type="button"
                        onClick={() => handleOptionSelect(q.id, opt)}
                        className={cn(
                          "w-full text-left rounded-lg border-2 px-3 py-2.5 transition-all text-sm leading-snug",
                          isSelected
                            ? `${cfg.selectedBg} ${cfg.selectedText} shadow-sm`
                            : `bg-muted/20 ${cfg.border} text-foreground`
                        )}
                      >
                        <span className="mr-1.5">{cfg.icon}</span>
                        <span className="font-semibold text-xs uppercase tracking-wide mr-1.5 opacity-60">{cfg.label}:</span>
                        {opt.text}
                      </button>
                    );
                  }) : (
                    Object.entries(LEVEL_CONFIG).map(([level, cfg]) => (
                      <button
                        key={level}
                        type="button"
                        onClick={() => handleOptionSelect(q.id, { level, text: cfg.label })}
                        className={cn(
                          "w-full text-left rounded-lg border-2 px-3 py-2.5 text-sm transition-all",
                          selectedLevel === level ? `${cfg.selectedBg} ${cfg.selectedText}` : `bg-muted/20 ${cfg.border}`
                        )}
                      >
                        {cfg.icon} {cfg.label}
                      </button>
                    ))
                  )}
                </div>

                {/* Evidence notes (expandable) */}
                {(selectedLevel && selectedLevel !== "not_applicable" || hasNotes) && (
                  <div className="border-t bg-muted/20">
                    <button
                      type="button"
                      className="w-full flex items-center justify-between px-4 py-2.5 text-xs font-medium text-muted-foreground"
                      onClick={() => setExpandedNotes(prev => ({ ...prev, [q.id]: !prev[q.id] }))}
                    >
                      <span className="flex items-center gap-2">
                        {hasNotes && <span className="w-1.5 h-1.5 rounded-full bg-primary inline-block" />}
                        Add evidence &amp; notes
                      </span>
                      {isNotesOpen ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                    </button>

                    {isNotesOpen && (
                      <div className="px-4 pb-4 space-y-3">
                        {selectedOption?.evidencePrompt && !ans.evidenceNotes && (
                          <div className="bg-blue-50 border border-blue-200 rounded-lg px-3 py-2.5 text-xs text-blue-700">
                            <span className="font-semibold">Suggested:</span> {selectedOption.evidencePrompt}
                          </div>
                        )}
                        <div className="space-y-1">
                          <Label className="text-xs">Your evidence</Label>
                          <Textarea
                            placeholder={selectedOption?.evidencePrompt || "What evidence supports your answer?"}
                            className="min-h-[90px] text-sm resize-none"
                            value={ans.evidenceNotes || ""}
                            onChange={e => handleFieldChange(q.id, "evidenceNotes", e.target.value)}
                          />
                          <NarrativeAssist label={`${q.questionText}: Your evidence`} value={ans.evidenceNotes || ""} onApply={text => handleFieldChange(q.id, "evidenceNotes", text)} access={{ kind: "questionnaire", token }} />
                        </div>
                        <div className="space-y-1">
                          <Label className="text-xs">Any actions needed?</Label>
                          <Textarea
                            placeholder="Any improvements you think are needed?"
                            className="min-h-[70px] text-sm resize-none"
                            value={ans.actionsRequired || ""}
                            onChange={e => handleFieldChange(q.id, "actionsRequired", e.target.value)}
                          />
                          <NarrativeAssist label={`${q.questionText}: Any actions needed?`} value={ans.actionsRequired || ""} onApply={text => handleFieldChange(q.id, "actionsRequired", text)} access={{ kind: "questionnaire", token }} />
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </CardContent>
            </Card>
          );
        })}
      </div>

      {/* Sticky submit footer */}
      <div className="fixed bottom-0 left-0 right-0 bg-white border-t p-4 shadow-lg">
        <div className="max-w-2xl mx-auto flex items-center justify-between gap-4">
          <div className="text-sm text-muted-foreground">
            {answeredCount} of {questions.length} answered
            {answeredCount < questions.length && <span className="text-amber-600"> — complete all questions before submitting</span>}
          </div>
          <Button
            onClick={handleSubmit}
            disabled={saveAnswers.isPending || answeredCount === 0}
            className="bg-primary px-6"
          >
            {saveAnswers.isPending ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <CheckCircle2 className="w-4 h-4 mr-2" />}
            Submit Assessment
          </Button>
        </div>
      </div>
    </div>
  );
}
