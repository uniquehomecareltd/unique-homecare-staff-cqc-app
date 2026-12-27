import { useState, useMemo } from "react";
import { useLocation, Link } from "wouter";
import {
  useListKloes,
  useListQuestionnaires,
  useListKloeQuestions,
  useCreateQuestionnaire,
} from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Progress } from "@/components/ui/progress";
import { useToast } from "@/hooks/use-toast";
import { ArrowRight, CheckCircle2, Clock, FileQuestion, Copy, Check } from "lucide-react";
import { cn, copyToClipboard } from "@/lib/utils";

const DOMAIN_ORDER = ["Safe", "Effective", "Caring", "Responsive", "Well-led"] as const;

const DOMAIN_STYLES: Record<string, { badge: string; heading: string; border: string }> = {
  Safe:       { badge: "bg-rose-100 text-rose-800",   heading: "text-rose-700",   border: "border-l-rose-400" },
  Effective:  { badge: "bg-blue-100 text-blue-800",   heading: "text-blue-700",   border: "border-l-blue-400" },
  Caring:     { badge: "bg-pink-100 text-pink-800",   heading: "text-pink-700",   border: "border-l-pink-400" },
  Responsive: { badge: "bg-amber-100 text-amber-800", heading: "text-amber-700",  border: "border-l-amber-400" },
  "Well-led": { badge: "bg-purple-100 text-purple-800", heading: "text-purple-700", border: "border-l-purple-400" },
};

export default function QuestionnairesOverview() {
  const [, setLocation] = useLocation();
  const [copiedId, setCopiedId] = useState<number | null>(null);
  const { toast } = useToast();

  const { data: kloes, isLoading: loadingKloes } = useListKloes();
  const { data: questionnaires, isLoading: loadingQuestionnaires } = useListQuestionnaires();
  const { data: kloeQuestions } = useListKloeQuestions();
  const createQuestionnaire = useCreateQuestionnaire();

  const questionCountByKloe = useMemo(() => {
    if (!kloeQuestions) return {} as Record<number, number>;
    return kloeQuestions.reduce((acc, q) => {
      acc[q.kloeId] = (acc[q.kloeId] || 0) + 1;
      return acc;
    }, {} as Record<number, number>);
  }, [kloeQuestions]);

  const copyShareLink = (q: { id: number; shareToken?: string | null }) => {
    if (!q.shareToken) return;
    const base = window.location.origin + (import.meta.env.BASE_URL || "/").replace(/\/$/, "");
    const url = `${base}/staff-respond/${q.shareToken}`;
    void copyToClipboard(url).then(() => {
      setCopiedId(q.id);
      toast({ title: "Link copied!", description: "Share this link with the staff member." });
      setTimeout(() => setCopiedId(null), 2500);
    });
  };

  const handleStart = (kloeId: number) => {
    createQuestionnaire.mutate({ data: { kloeId } }, {
      onSuccess: (newQ) => setLocation(`/questionnaires/${newQ.id}`),
      onError: () => toast({ title: "Failed to start assessment", variant: "destructive" }),
    });
  };

  const domainGroups = useMemo(() => {
    if (!kloes) return {} as Record<string, typeof kloes>;
    return kloes.reduce((acc, kloe) => {
      const d = kloe.domainName;
      if (!acc[d]) acc[d] = [];
      acc[d].push(kloe);
      return acc;
    }, {} as Record<string, typeof kloes>);
  }, [kloes]);

  const summary = useMemo(() => {
    if (!questionnaires) return { completed: 0, inProgress: 0, notStarted: kloes?.length ?? 0 };
    const started = new Set(questionnaires.map(q => q.kloeId));
    const completed = questionnaires.filter(q => q.status === "complete").length;
    const inProgress = questionnaires.filter(q => q.status !== "complete").length;
    const notStarted = (kloes?.length ?? 0) - started.size;
    return { completed, inProgress, notStarted };
  }, [kloes, questionnaires]);

  const isLoading = loadingKloes || loadingQuestionnaires;

  if (isLoading) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-8 w-64" />
        <div className="grid grid-cols-3 gap-4">
          <Skeleton className="h-20" /><Skeleton className="h-20" /><Skeleton className="h-20" />
        </div>
        <div className="grid md:grid-cols-2 gap-4">
          {[1,2,3,4].map(i => <Skeleton key={i} className="h-28" />)}
        </div>
      </div>
    );
  }

  const totalKloes = kloes?.length ?? 0;
  const overallPct = totalKloes > 0 ? Math.round((summary.completed / totalKloes) * 100) : 0;

  return (
    <div className="space-y-8 pb-10">
      {/* Header */}
      <div>
        <h1 className="text-2xl md:text-3xl font-bold tracking-tight mb-2">CQC Self-Assessment</h1>
        <p className="text-muted-foreground">
          Work through each of the 20 Key Lines of Enquiry (KLOEs) across the 5 CQC domains. For each KLOE, answer the assessment questions and record your evidence.
        </p>
      </div>

      {/* Summary cards */}
      <div className="grid grid-cols-3 gap-4">
        <Card className="bg-emerald-50/50 border-emerald-200">
          <CardContent className="p-4 text-center">
            <p className="text-3xl font-bold text-emerald-600">{summary.completed}</p>
            <p className="text-sm text-emerald-700 mt-1">Completed</p>
          </CardContent>
        </Card>
        <Card className="bg-amber-50/50 border-amber-200">
          <CardContent className="p-4 text-center">
            <p className="text-3xl font-bold text-amber-600">{summary.inProgress}</p>
            <p className="text-sm text-amber-700 mt-1">In Progress</p>
          </CardContent>
        </Card>
        <Card className="bg-muted/40">
          <CardContent className="p-4 text-center">
            <p className="text-3xl font-bold text-muted-foreground">{summary.notStarted}</p>
            <p className="text-sm text-muted-foreground mt-1">Not Started</p>
          </CardContent>
        </Card>
      </div>

      {/* Overall progress bar */}
      {summary.completed > 0 && (
        <div className="space-y-1.5">
          <div className="flex justify-between text-sm">
            <span className="text-muted-foreground font-medium">Overall progress</span>
            <span className="font-semibold">{summary.completed} / {totalKloes} KLOEs complete ({overallPct}%)</span>
          </div>
          <Progress value={overallPct} className="h-2.5" />
        </div>
      )}

      {/* KLOE sections in fixed CQC domain order */}
      {DOMAIN_ORDER.map(domain => {
        const kloesInDomain = domainGroups[domain];
        if (!kloesInDomain?.length) return null;
        const styles = DOMAIN_STYLES[domain];

        return (
          <div key={domain} className="space-y-3">
            <div className="flex items-center gap-3">
              <span className={cn("text-xs font-bold px-2.5 py-1 rounded-full", styles.badge)}>{domain}</span>
              <span className="text-muted-foreground text-sm">
                {kloesInDomain.filter(k => questionnaires?.find(q => q.kloeId === k.id)?.status === "complete").length} / {kloesInDomain.length} complete
              </span>
            </div>

            <div className="grid md:grid-cols-2 gap-3">
              {kloesInDomain
                .sort((a, b) => a.code.localeCompare(b.code))
                .map(kloe => {
                  const questionnaire = questionnaires?.find(q => q.kloeId === kloe.id);
                  const isComplete = questionnaire?.status === "complete";
                  const isInProgress = questionnaire && !isComplete;
                  const qCount = questionCountByKloe[kloe.id] ?? 0;
                  const pct = questionnaire
                    ? Math.round(((questionnaire.answeredQuestions ?? 0) / (questionnaire.totalQuestions || 1)) * 100)
                    : 0;

                  return (
                    <Card
                      key={kloe.id}
                      className={cn(
                        "border-l-4 transition-shadow",
                        styles.border,
                        isComplete ? "bg-emerald-50/30" : "bg-card"
                      )}
                    >
                      <CardContent className="p-4 space-y-3">
                        {/* KLOE code + status */}
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <Badge variant="outline" className="font-mono text-xs shrink-0">{kloe.code}</Badge>
                            {isComplete && (
                              <Badge className="bg-emerald-100 text-emerald-800 border-0 text-xs">
                                <CheckCircle2 className="w-3 h-3 mr-1" /> Complete
                              </Badge>
                            )}
                            {isInProgress && (
                              <Badge variant="outline" className="text-amber-700 bg-amber-50 border-amber-200 text-xs">
                                <Clock className="w-3 h-3 mr-1" /> In Progress
                              </Badge>
                            )}
                          </div>
                          <span className="text-xs text-muted-foreground whitespace-nowrap shrink-0 flex items-center gap-1">
                            <FileQuestion className="w-3 h-3" /> {qCount} questions
                          </span>
                        </div>

                        {/* KLOE question text */}
                        <p className="text-sm font-medium leading-snug">{kloe.question}</p>

                        {/* Progress bar when in progress */}
                        {isInProgress && (
                          <div className="space-y-1">
                            <div className="flex justify-between text-xs text-muted-foreground">
                              <span>{questionnaire.answeredQuestions ?? 0} of {questionnaire.totalQuestions ?? 0} answered</span>
                              <span>{pct}%</span>
                            </div>
                            <Progress value={pct} className="h-1.5" />
                          </div>
                        )}

                        {/* Actions */}
                        <div className="flex items-center gap-2 pt-1">
                          {questionnaire ? (
                            <>
                              <Link href={`/questionnaires/${questionnaire.id}`} className="flex-1">
                                <Button variant={isComplete ? "outline" : "default"} size="sm" className="w-full h-8 text-xs gap-1.5">
                                  {isComplete ? "Review" : "Continue"} <ArrowRight className="w-3 h-3" />
                                </Button>
                              </Link>
                              <Button
                                variant="ghost"
                                size="sm"
                                className="h-8 px-2 text-xs text-muted-foreground"
                                onClick={() => copyShareLink(questionnaire)}
                                title="Copy staff link"
                              >
                                {copiedId === questionnaire.id
                                  ? <Check className="w-3.5 h-3.5 text-emerald-600" />
                                  : <Copy className="w-3.5 h-3.5" />}
                              </Button>
                            </>
                          ) : (
                            <Button
                              variant="outline"
                              size="sm"
                              className="w-full h-8 text-xs gap-1.5"
                              onClick={() => handleStart(kloe.id)}
                              disabled={createQuestionnaire.isPending}
                            >
                              Start Assessment <ArrowRight className="w-3 h-3" />
                            </Button>
                          )}
                        </div>
                      </CardContent>
                    </Card>
                  );
                })}
            </div>
          </div>
        );
      })}
    </div>
  );
}
