import { useState, useEffect, useRef, useMemo } from "react";
import { useParams, Link, useLocation } from "wouter";
import { NarrativeAssist } from "@/components/NarrativeAssist";
import {
  useGetQuestionnaire,
  useUpdateQuestionnaire,
  useSaveQuestionnaireAnswers,
  getGetQuestionnaireQueryKey,
} from "@workspace/api-client-react";
import type { AnswerInput } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Card, CardContent } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { ArrowLeft, CheckCircle2, Loader2, ChevronDown, ChevronUp, TrendingUp, Paperclip } from "lucide-react";
import { EvidenceUploader } from "@/components/EvidenceUploader";
import { useToast } from "@/hooks/use-toast";
import { useQueryClient } from "@tanstack/react-query";
import { Progress } from "@/components/ui/progress";
import { cn } from "@/lib/utils";

type AnswerOption = { level: string; text: string; evidencePrompt?: string };

// Static option definitions — explicit classes so Tailwind v4 always includes them
const OPTIONS_DEFAULT: AnswerOption[] = [
  { level: "fully_met",      text: "Fully Met" },
  { level: "partially_met",  text: "Partially Met" },
  { level: "not_met",        text: "Not Met" },
  { level: "not_applicable", text: "Not Applicable" },
];

function getOptionStyle(level: string, selected: boolean): string {
  if (level === "fully_met") {
    return selected
      ? "bg-emerald-100 border-emerald-500 text-emerald-900 ring-2 ring-emerald-400 shadow"
      : "bg-white border-gray-300 hover:bg-emerald-50 hover:border-emerald-400 text-gray-800";
  }
  if (level === "partially_met") {
    return selected
      ? "bg-amber-100 border-amber-500 text-amber-900 ring-2 ring-amber-400 shadow"
      : "bg-white border-gray-300 hover:bg-amber-50 hover:border-amber-400 text-gray-800";
  }
  if (level === "not_met") {
    return selected
      ? "bg-rose-100 border-rose-500 text-rose-900 ring-2 ring-rose-400 shadow"
      : "bg-white border-gray-300 hover:bg-rose-50 hover:border-rose-400 text-gray-800";
  }
  // not_applicable
  return selected
    ? "bg-slate-200 border-slate-500 text-slate-800 ring-2 ring-slate-400 shadow"
    : "bg-white border-gray-300 hover:bg-slate-50 hover:border-slate-400 text-gray-800";
}

function getOptionIcon(level: string): string {
  if (level === "fully_met")      return "✅";
  if (level === "partially_met")  return "⚠️";
  if (level === "not_met")        return "❌";
  return "—";
}

function parseOptions(optionsJson: string | null | undefined): AnswerOption[] {
  if (!optionsJson) return [];
  try { return JSON.parse(optionsJson); } catch { return []; }
}

function calculateRating(answers: Record<number, AnswerInput>, totalQuestions: number): string | null {
  if (totalQuestions === 0) return null;
  const answered = Object.values(answers).filter(a => a.response);
  if (answered.length < Math.ceil(totalQuestions * 0.5)) return null;
  const substantive = answered.filter(a => a.response !== "not_applicable");
  if (substantive.length === 0) return null;
  const fullyMet = substantive.filter(a => a.response === "fully_met").length;
  const partiallyMet = substantive.filter(a => a.response === "partially_met").length;
  const notMet = substantive.filter(a => a.response === "not_met").length;
  const total = substantive.length;
  const notMetPct = notMet / total;
  if (notMetPct > 0.3) return "Inadequate";
  if (notMet > 0 || partiallyMet / total > 0.4) return "Requires Improvement";
  if (fullyMet / total >= 0.8) return "Outstanding";
  return "Good";
}

function RatingPanel({ rating, breakdown }: {
  rating: string;
  breakdown: { fully_met: number; partially_met: number; not_met: number; not_applicable: number };
}) {
  const config: Record<string, { bg: string; border: string; text: string; desc: string }> = {
    Outstanding:          { bg: "bg-purple-50",  border: "border-purple-300",  text: "text-purple-800", desc: "The service is performing exceptionally well." },
    Good:                 { bg: "bg-emerald-50", border: "border-emerald-300", text: "text-emerald-800", desc: "The service is performing well and meeting expectations." },
    "Requires Improvement": { bg: "bg-amber-50",  border: "border-amber-300",  text: "text-amber-800", desc: "The service needs improvement. Action is needed." },
    Inadequate:           { bg: "bg-rose-50",    border: "border-rose-300",    text: "text-rose-800",   desc: "The service is performing badly. Significant improvement required." },
  };
  const c = config[rating] ?? config["Good"];
  return (
    <div className={cn("rounded-xl border-2 p-5 space-y-3", c.bg, c.border)}>
      <div className="flex items-center gap-2">
        <TrendingUp className={cn("w-4 h-4", c.text)} />
        <span className={cn("text-sm font-semibold", c.text)}>Current Rating</span>
        <span className="text-xs text-muted-foreground ml-auto">Based on answers so far</span>
      </div>
      <div className={cn("text-2xl font-bold", c.text)}>{rating}</div>
      <p className={cn("text-sm opacity-80", c.text)}>{c.desc}</p>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1">
        <div className="rounded-lg border px-3 py-2 text-center text-emerald-700 bg-emerald-50 border-emerald-200"><p className="text-xl font-bold">{breakdown.fully_met}</p><p className="text-xs font-medium">Fully Met</p></div>
        <div className="rounded-lg border px-3 py-2 text-center text-amber-700 bg-amber-50 border-amber-200"><p className="text-xl font-bold">{breakdown.partially_met}</p><p className="text-xs font-medium">Partial</p></div>
        <div className="rounded-lg border px-3 py-2 text-center text-rose-700 bg-rose-50 border-rose-200"><p className="text-xl font-bold">{breakdown.not_met}</p><p className="text-xs font-medium">Not Met</p></div>
        <div className="rounded-lg border px-3 py-2 text-center text-slate-600 bg-slate-50 border-slate-200"><p className="text-xl font-bold">{breakdown.not_applicable}</p><p className="text-xs font-medium">N/A</p></div>
      </div>
    </div>
  );
}

export default function QuestionnaireForm() {
  const { id } = useParams<{ id: string }>();
  const qId = Number(id);
  const [, setLocation] = useLocation();
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const { data: qData, isLoading } = useGetQuestionnaire(qId, {
    query: { enabled: !!qId, queryKey: getGetQuestionnaireQueryKey(qId) }
  });

  const updateQuestionnaire = useUpdateQuestionnaire();
  const saveAnswers = useSaveQuestionnaireAnswers();

  const [answers, setAnswers] = useState<Record<number, AnswerInput>>({});
  const [completedBy, setCompletedBy] = useState("");
  const [saveStatus, setSaveStatus] = useState<"idle" | "saving" | "saved">("idle");
  const [expandedNotes, setExpandedNotes] = useState<Record<number, boolean>>({});

  const initializedForId = useRef<number | null>(null);
  const lastSavedRef = useRef<string>("");
  const saveTimeoutRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const mutateAnswersFnRef = useRef(saveAnswers.mutate);
  mutateAnswersFnRef.current = saveAnswers.mutate;

  useEffect(() => {
    if (qData && initializedForId.current !== qId) {
      initializedForId.current = qId;
      setCompletedBy(qData.completedBy || "");
      const initialAnswers: Record<number, AnswerInput> = {};
      qData.answers?.forEach(a => {
        initialAnswers[a.questionId] = {
          questionId: a.questionId,
          response: a.response,
          evidenceNotes: a.evidenceNotes,
          actionsRequired: a.actionsRequired,
        };
      });
      setAnswers(initialAnswers);
      lastSavedRef.current = JSON.stringify(initialAnswers);
    }
  }, [qData, qId]);

  useEffect(() => {
    if (initializedForId.current !== qId) return;
    const currentJson = JSON.stringify(answers);
    if (currentJson === lastSavedRef.current) return;
    setSaveStatus("saving");
    if (saveTimeoutRef.current) clearTimeout(saveTimeoutRef.current);
    saveTimeoutRef.current = setTimeout(() => {
      mutateAnswersFnRef.current(
        { id: qId, data: { answers: Object.values(answers) } },
        {
          onSuccess: () => {
            setSaveStatus("saved");
            lastSavedRef.current = currentJson;
            queryClient.invalidateQueries({ queryKey: getGetQuestionnaireQueryKey(qId) });
            setTimeout(() => setSaveStatus("idle"), 2000);
          },
          onError: () => {
            setSaveStatus("idle");
            toast({ title: "Failed to auto-save", variant: "destructive" });
          },
        }
      );
    }, 1200);
    return () => { if (saveTimeoutRef.current) clearTimeout(saveTimeoutRef.current); };
  }, [answers, qId, queryClient, toast]);

  const questions = useMemo(() => qData?.questions?.slice().sort((a, b) => a.sortOrder - b.sortOrder) ?? [], [qData]);
  const answeredCount = useMemo(() => Object.values(answers).filter(a => a.response).length, [answers]);
  const progress = Math.round((answeredCount / (questions.length || 1)) * 100);

  const autoRating = useMemo(() => calculateRating(answers, questions.length), [answers, questions.length]);

  const answerBreakdown = useMemo(() => {
    const vals = Object.values(answers).filter(a => a.response);
    return {
      fully_met:      vals.filter(a => a.response === "fully_met").length,
      partially_met:  vals.filter(a => a.response === "partially_met").length,
      not_met:        vals.filter(a => a.response === "not_met").length,
      not_applicable: vals.filter(a => a.response === "not_applicable").length,
    };
  }, [answers]);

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
          ? (prev[questionId]?.evidenceNotes ?? "")
          : (prev[questionId]?.evidenceNotes || option.evidencePrompt || ""),
      },
    }));
    if (!alreadySelected && option.level !== "not_applicable") {
      setExpandedNotes(prev => ({ ...prev, [questionId]: true }));
    }
  };

  const handleFieldChange = (questionId: number, field: keyof AnswerInput, value: string) => {
    setAnswers(prev => ({
      ...prev,
      [questionId]: { ...prev[questionId], questionId, [field]: value },
    }));
  };

  const markComplete = () => {
    const rating = autoRating ?? undefined;
    updateQuestionnaire.mutate(
      { id: qId, data: { completedBy, overallRating: rating ?? null, status: "complete" } },
      {
        onSuccess: () => {
          queryClient.invalidateQueries({ queryKey: getGetQuestionnaireQueryKey(qId) });
          toast({ title: "Assessment completed!", description: rating ? `Rating: ${rating}` : undefined });
          setLocation("/questionnaires");
        },
      }
    );
  };

  const saveDraft = () => {
    updateQuestionnaire.mutate(
      { id: qId, data: { completedBy, status: "draft" } },
      { onSuccess: () => toast({ title: "Draft saved" }) }
    );
  };

  if (isLoading || !qData) {
    return (
      <div className="space-y-6 max-w-4xl mx-auto">
        <Skeleton className="h-8 w-24" />
        <Skeleton className="h-40 w-full" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  const allAnswered = answeredCount === questions.length && questions.length > 0;

  return (
    <div className="space-y-5 max-w-4xl mx-auto">
      {/* Header nav */}
      <div className="flex items-center justify-between">
        <Link href="/questionnaires">
          <Button variant="ghost" className="pl-0 text-muted-foreground hover:text-foreground">
            <ArrowLeft className="w-4 h-4 mr-2" /> Back to Self-Assessment
          </Button>
        </Link>
        <div className="flex items-center gap-2 text-sm">
          {saveStatus === "saving" && <span className="text-muted-foreground flex items-center gap-1"><Loader2 className="w-3 h-3 animate-spin" /> Saving…</span>}
          {saveStatus === "saved" && <span className="text-emerald-600 flex items-center gap-1"><CheckCircle2 className="w-3 h-3" /> Saved</span>}
        </div>
      </div>

      {/* KLOE header card */}
      <div className="bg-card border rounded-xl p-5 shadow-sm space-y-3">
        <div className="flex items-center gap-2">
          <Badge variant="secondary" className="font-mono text-xs bg-primary/10 text-primary">{qData.kloeCode}</Badge>
          <span className="text-xs font-medium text-muted-foreground">{qData.kloeDomainName}</span>
          <Badge variant={qData.status === "complete" ? "secondary" : "outline"} className="text-xs ml-auto">
            {qData.status === "complete" ? "Completed" : "Draft"}
          </Badge>
        </div>
        <p className="text-base font-semibold text-foreground leading-snug">{qData.kloeQuestion}</p>
        <div className="flex flex-wrap items-center gap-3 border-t pt-3">
          <div className="flex items-center gap-2 flex-1 min-w-[160px]">
            <Label className="text-xs text-muted-foreground shrink-0">Completed by</Label>
            <input
              type="text"
              placeholder="Your name"
              className="flex-1 border rounded-md px-2 py-1 text-xs focus:outline-none focus:ring-2 focus:ring-primary/40"
              value={completedBy}
              onChange={e => setCompletedBy(e.target.value)}
              onBlur={() => updateQuestionnaire.mutate({ id: qId, data: { completedBy } })}
            />
          </div>
          <div className="flex items-center gap-2 flex-1 min-w-[160px]">
            <Progress value={progress} className="h-1.5 flex-1" />
            <span className="text-xs text-muted-foreground whitespace-nowrap">{answeredCount}/{questions.length} answered</span>
          </div>
        </div>
      </div>

      {/* Live rating panel */}
      {autoRating && (
        <RatingPanel rating={autoRating} breakdown={answerBreakdown} />
      )}

      {/* Questions heading */}
      <div className="flex items-center gap-3">
        <h2 className="text-sm font-semibold text-muted-foreground uppercase tracking-wide">Assessment Questions</h2>
        <div className="flex-1 h-px bg-border" />
        <span className="text-xs text-muted-foreground">{questions.length} questions</span>
      </div>

      {/* Questions */}
      <div className="space-y-5">
        {questions.map((q, idx) => {
          const ans = answers[q.id] ?? { questionId: q.id };
          const options = parseOptions(q.optionsJson);
          const displayOptions = options.length > 0 ? options : OPTIONS_DEFAULT;
          const selectedLevel = ans.response ?? "";
          const selectedOption = displayOptions.find(o => o.level === selectedLevel);
          const isNotesExpanded = expandedNotes[q.id];
          const hasNotes = !!(ans.evidenceNotes || ans.actionsRequired);
          const isAnswered = !!selectedLevel;

          return (
            <Card key={q.id} className={cn(
              "border-2 transition-colors",
              isAnswered
                ? selectedLevel === "fully_met"      ? "border-emerald-400"
                : selectedLevel === "partially_met"  ? "border-amber-400"
                : selectedLevel === "not_met"        ? "border-rose-400"
                :                                      "border-slate-300"
                : "border-border"
            )}>
              <CardContent className="p-0">
                {/* Question header */}
                <div className="px-5 pt-5 pb-3">
                  <div className="flex items-start gap-3">
                    <span className={cn(
                      "flex-shrink-0 w-7 h-7 rounded-full text-xs font-bold flex items-center justify-center mt-0.5 border-2",
                      isAnswered
                        ? selectedLevel === "fully_met"     ? "bg-emerald-100 border-emerald-400 text-emerald-800"
                        : selectedLevel === "partially_met" ? "bg-amber-100 border-amber-400 text-amber-800"
                        : selectedLevel === "not_met"       ? "bg-rose-100 border-rose-400 text-rose-800"
                        :                                     "bg-slate-100 border-slate-400 text-slate-600"
                        : "bg-gray-100 border-gray-300 text-gray-500"
                    )}>
                      {isAnswered ? <span>{getOptionIcon(selectedLevel)}</span> : <span className="text-xs">{idx + 1}</span>}
                    </span>
                    <div className="flex-1">
                      <p className="text-sm font-semibold text-foreground leading-snug">{q.questionText}</p>
                      {q.helpText && (
                        <p className="text-xs text-muted-foreground mt-1 leading-relaxed italic">{q.helpText}</p>
                      )}
                    </div>
                  </div>
                </div>

                {/* Answer options */}
                <div className="px-5 pb-5 space-y-2">
                  <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-3">
                    Select your answer:
                  </p>
                  {displayOptions.map(opt => {
                    const isSelected = selectedLevel === opt.level;
                    return (
                      <button
                        key={opt.level}
                        type="button"
                        onClick={() => handleOptionSelect(q.id, opt)}
                        className={cn(
                          "w-full text-left rounded-lg border-2 px-4 py-3 cursor-pointer transition-colors",
                          getOptionStyle(opt.level, isSelected)
                        )}
                      >
                        <div className="flex items-center gap-3">
                          <span className="text-lg leading-none w-6 text-center flex-shrink-0">{getOptionIcon(opt.level)}</span>
                          <div className="flex-1 min-w-0">
                            <p className="font-semibold text-sm leading-snug">
                              {opt.level === "fully_met"      ? "Fully Met"
                              : opt.level === "partially_met" ? "Partially Met"
                              : opt.level === "not_met"       ? "Not Met"
                              : "Not Applicable"}
                            </p>
                            {opt.text && opt.text !== "Fully Met" && opt.text !== "Partially Met" && opt.text !== "Not Met" && opt.text !== "Not Applicable" && (
                              <p className="text-xs text-muted-foreground mt-0.5 leading-snug">{opt.text}</p>
                            )}
                          </div>
                          {isSelected && (
                            <CheckCircle2 className={cn(
                              "w-4 h-4 flex-shrink-0",
                              opt.level === "fully_met"      ? "text-emerald-600"
                              : opt.level === "partially_met" ? "text-amber-600"
                              : opt.level === "not_met"       ? "text-rose-600"
                              : "text-slate-500"
                            )} />
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>

                {/* Evidence & actions — shown after answering */}
                {(isAnswered || hasNotes) && (
                  <div className="border-t bg-muted/20">
                    <button
                      type="button"
                      className="w-full flex items-center justify-between px-5 py-3 text-xs font-medium text-muted-foreground hover:text-foreground transition-colors"
                      onClick={() => setExpandedNotes(prev => ({ ...prev, [q.id]: !prev[q.id] }))}
                    >
                      <span className="flex items-center gap-2">
                        {hasNotes && <span className="w-1.5 h-1.5 rounded-full bg-primary inline-block" />}
                        Add evidence &amp; actions
                        {!hasNotes && isAnswered && selectedLevel !== "not_applicable" && (
                          <span className="text-muted-foreground/60 font-normal">— click to record your evidence</span>
                        )}
                      </span>
                      {isNotesExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                    </button>
                    {isNotesExpanded && (
                      <div className="px-5 pb-5 space-y-4">
                        {selectedOption?.evidencePrompt && !ans.evidenceNotes && (
                          <div className="bg-blue-50 border border-blue-200 rounded-lg px-4 py-3 text-xs text-blue-700 leading-relaxed">
                            <span className="font-semibold">Suggested evidence:</span> {selectedOption.evidencePrompt}
                          </div>
                        )}
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                          <div className="space-y-1.5">
                            <Label className="text-xs text-muted-foreground">Your evidence</Label>
                            <Textarea
                              placeholder="Describe the evidence you have for this answer…"
                              className="min-h-[100px] resize-y text-sm"
                              value={ans.evidenceNotes ?? ""}
                              onChange={e => handleFieldChange(q.id, "evidenceNotes", e.target.value)}
                            />
                            <NarrativeAssist label={`${q.questionText}: Your evidence`} value={ans.evidenceNotes ?? ""} onApply={text => handleFieldChange(q.id, "evidenceNotes", text)} />
                          </div>
                          <div className="space-y-1.5">
                            <Label className="text-xs text-muted-foreground">Actions required</Label>
                            <Textarea
                              placeholder="What improvements are needed? Who is responsible? By when?"
                              className="min-h-[100px] resize-y text-sm"
                              value={ans.actionsRequired ?? ""}
                              onChange={e => handleFieldChange(q.id, "actionsRequired", e.target.value)}
                            />
                            <NarrativeAssist label={`${q.questionText}: Actions required`} value={ans.actionsRequired ?? ""} onApply={text => handleFieldChange(q.id, "actionsRequired", text)} />
                          </div>
                        </div>
                        <div className="space-y-1.5">
                          <Label className="text-xs text-muted-foreground flex items-center gap-1.5">
                            <Paperclip className="w-3 h-3" />
                            Supporting files
                          </Label>
                          <EvidenceUploader questionnaireId={qId} questionId={q.id} />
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

      {/* Bottom action bar — inline (not fixed) so it can't cover content */}
      <div className="sticky bottom-4 left-0 right-0 z-10">
        <div className="bg-card border rounded-xl shadow-lg p-4 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <span className="text-sm text-muted-foreground">{answeredCount} of {questions.length} answered</span>
            {autoRating && (
              <Badge className={cn(
                "text-xs border",
                autoRating === "Outstanding"          ? "bg-purple-100 text-purple-800 border-purple-300" :
                autoRating === "Good"                 ? "bg-emerald-100 text-emerald-800 border-emerald-300" :
                autoRating === "Requires Improvement" ? "bg-amber-100 text-amber-800 border-amber-300" :
                "bg-rose-100 text-rose-800 border-rose-300"
              )}>
                {autoRating}
              </Badge>
            )}
          </div>
          <div className="flex gap-2">
            <Button variant="outline" onClick={saveDraft} disabled={updateQuestionnaire.isPending} size="sm">
              Save Draft
            </Button>
            <Button
              onClick={markComplete}
              disabled={updateQuestionnaire.isPending || !allAnswered}
              size="sm"
              title={!allAnswered ? `${questions.length - answeredCount} questions remaining` : undefined}
            >
              {updateQuestionnaire.isPending
                ? <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                : <CheckCircle2 className="w-4 h-4 mr-2" />}
              {allAnswered ? `Complete${autoRating ? ` — ${autoRating}` : ""}` : `${questions.length - answeredCount} remaining`}
            </Button>
          </div>
        </div>
      </div>

      <div className="h-4" />
    </div>
  );
}
