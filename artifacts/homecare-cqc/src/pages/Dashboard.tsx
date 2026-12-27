import { useState } from "react";
import { Link } from "wouter";
import { useGetDashboardSummary, getGetDashboardSummaryQueryKey, getListReadinessReportsQueryKey, useListReadinessReports, useSuggestOverallRating, type ReadinessReport } from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { RatingBadge } from "@/components/shared/RatingBadge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ScrollArea } from "@/components/ui/scroll-area";
import { ArrowRight, Activity, AlertCircle, CheckCircle2, ShieldAlert, ChevronDown, ChevronUp, X, BookOpen, ShieldCheck, ClipboardCheck, Users, Heart, Files, FileText, ListChecks, ClipboardList, FileBarChart, TrendingUp, AlertTriangle, Download } from "lucide-react";
import { format } from "date-fns";
import { cn } from "@/lib/utils";
import { downloadReadinessReportPdf } from "@/lib/readiness-report-pdf";
import { useFeatures } from "@/hooks/use-features";

const GUIDE_SECTIONS = [
  {
    icon: ShieldCheck,
    title: "KLOEs",
    href: "/kloes",
    description: "Start here. KLOEs (Key Lines of Enquiry) are the questions CQC inspectors use to judge a service. The app organises all 101 questions across the 20 KLOEs in 5 domains — Safe, Effective, Caring, Responsive, and Well-Led. Open each KLOE to set your self-assessed rating (Outstanding → Inadequate), record evidence, and create improvement actions.",
  },
  {
    icon: ClipboardCheck,
    title: "CQC Self-Assessment",
    href: "/questionnaires",
    description: "Run structured questionnaires for any KLOE. Each questionnaire contains all the sub-questions for that KLOE with pre-populated answer options (Fully Met / Partially Met / Not Met). You can complete these yourself or share a link with a staff member — they respond on their phone with no login needed, and their answers feed straight back here.",
  },
  {
    icon: Users,
    title: "Staff Development",
    href: "/staff-surveys",
    description: "Send staff development surveys to team members. Use these to capture training needs, confidence levels, and wellbeing. Responses are anonymous and help evidence your approach to staff support during an inspection.",
  },
  {
    icon: Heart,
    title: "Family Feedback",
    href: "/family-surveys",
    description: "Collect feedback from people who receive care and their families. Share a unique link via text or email — no app or account needed. Responses are stored here and can be quoted as evidence of a person-centred, caring service.",
  },
  {
    icon: Files,
    title: "Evidence Library",
    href: "/evidence",
    description: "Store and tag evidence against specific KLOEs. Each item records what the evidence is, when it was collected, and which KLOE it supports. A well-stocked evidence library is the difference between a Good and Outstanding rating.",
  },
  {
    icon: FileText,
    title: "Documents",
    href: "/documents",
    description: "Upload policies, procedures, and other key documents. Documents can be linked to KLOEs so you always know which policies support which inspection criteria. Staff can open and read every file.",
  },
  {
    icon: ListChecks,
    title: "Action Plan",
    href: "/actions",
    description: "Any gap identified during a self-assessment or KLOE review can be turned into a tracked action. Actions have a priority, due date, and owner. The dashboard flags overdue actions so nothing slips through before an inspection.",
  },
  {
    icon: ClipboardList,
    title: "Audit Log",
    href: "/audits",
    description: "Record internal mock inspections and external audit outcomes. Logging audits builds a chronological evidence trail of continuous improvement — one of the strongest signals CQC look for when awarding Good or Outstanding.",
  },
];

function GettingStartedGuide() {
  const dismissed = localStorage.getItem("uh_guide_dismissed") === "1";
  const [hidden, setHidden] = useState(dismissed);
  const [expanded, setExpanded] = useState(!dismissed);

  function dismiss() {
    localStorage.setItem("uh_guide_dismissed", "1");
    setHidden(true);
  }

  if (hidden) {
    return (
      <button
        onClick={() => { setHidden(false); setExpanded(true); localStorage.removeItem("uh_guide_dismissed"); }}
        className="flex items-center gap-2 text-sm text-primary font-medium hover:underline"
      >
        <BookOpen className="w-4 h-4" /> Show getting started guide
      </button>
    );
  }

  return (
    <Card className="border-primary/20 bg-primary/5">
      <CardHeader className="pb-3">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="flex items-center justify-center w-9 h-9 rounded-lg bg-primary text-white shrink-0">
              <BookOpen className="w-5 h-5" />
            </div>
            <div>
              <CardTitle className="text-base">Getting Started with Unique Homecare CQC Compliance</CardTitle>
              <CardDescription className="mt-0.5">
                This system helps you prepare for a CQC inspection by tracking your evidence, ratings, and improvement actions across all five key domains.
              </CardDescription>
            </div>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <Button variant="ghost" size="sm" className="h-8 w-8 p-0" onClick={() => setExpanded(e => !e)}>
              {expanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
            </Button>
            <Button variant="ghost" size="sm" className="h-8 w-8 p-0 text-muted-foreground" onClick={dismiss}>
              <X className="w-4 h-4" />
            </Button>
          </div>
        </div>
      </CardHeader>

      {expanded && (
        <CardContent className="pt-0 space-y-5">
          <div className="rounded-lg bg-white border border-primary/15 p-4 space-y-1.5">
            <p className="text-sm font-semibold text-foreground">Recommended first steps</p>
            <ol className="text-sm text-muted-foreground space-y-1 list-decimal list-inside">
              <li>Go to <Link href="/kloes" className="text-primary font-medium hover:underline">KLOEs</Link> and set a self-assessed rating for each question using available evidence.</li>
              <li>Where you find a gap, click <strong>Add Action</strong> to create a tracked improvement task.</li>
              <li>Upload your key policies in <Link href="/documents" className="text-primary font-medium hover:underline">Documents</Link> so staff can read them.</li>
              <li>Start a <Link href="/questionnaires" className="text-primary font-medium hover:underline">Self-Assessment questionnaire</Link> and share the staff link so your team can contribute.</li>
              <li>Log a mock inspection in the <Link href="/audits" className="text-primary font-medium hover:underline">Audit Log</Link> to track your baseline rating.</li>
            </ol>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            {GUIDE_SECTIONS.map(({ icon: Icon, title, href, description }) => (
              <Link key={href} href={href} className="group block rounded-lg border bg-white p-4 hover:border-primary/40 hover:shadow-sm transition-all">
                <div className="flex items-center gap-2 mb-2">
                  <Icon className="w-4 h-4 text-primary shrink-0" />
                  <span className="text-sm font-semibold group-hover:text-primary transition-colors">{title}</span>
                  <ArrowRight className="w-3.5 h-3.5 ml-auto opacity-0 group-hover:opacity-100 text-primary transition-opacity" />
                </div>
                <p className="text-xs text-muted-foreground leading-relaxed">{description}</p>
              </Link>
            ))}
          </div>

          <p className="text-xs text-muted-foreground text-center">
            Click <strong>✕</strong> above to dismiss this guide — you can bring it back at any time using the link below the dashboard header.
          </p>
        </CardContent>
      )}
    </Card>
  );
}

const READINESS_COLORS: Record<string, string> = {
  "Ready": "text-emerald-600 bg-emerald-50 border-emerald-200",
  "Nearly Ready": "text-blue-600 bg-blue-50 border-blue-200",
  "Needs Work": "text-amber-600 bg-amber-50 border-amber-200",
  "Not Ready": "text-rose-600 bg-rose-50 border-rose-200",
};

function ReadinessReportDialog({ report, open, onClose }: { report: ReadinessReport; open: boolean; onClose: () => void }) {
  function handleDownloadPdf() {
    downloadReadinessReportPdf(report);
  }

  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-w-3xl p-0 gap-0 overflow-hidden" style={{ maxHeight: "90vh" }}>
        <DialogHeader className="px-6 pt-6 pb-4 border-b">
          <div className="flex items-start justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="flex items-center justify-center w-9 h-9 rounded-lg bg-primary text-white shrink-0">
                <FileBarChart className="w-5 h-5" />
              </div>
              <div>
                <DialogTitle className="text-lg">CQC Readiness Report</DialogTitle>
                <p className="text-sm text-muted-foreground mt-0.5">Generated {format(new Date(report.createdAt), "dd MMM yyyy, HH:mm")}</p>
              </div>
            </div>
            <Button variant="outline" size="sm" onClick={handleDownloadPdf} className="shrink-0 print:hidden">
              <Download className="w-4 h-4 mr-2" /> Download PDF
            </Button>
          </div>
        </DialogHeader>

        <ScrollArea className="flex-1 overflow-auto" style={{ maxHeight: "calc(90vh - 100px)" }}>
          <div className="px-6 py-5 space-y-6">

            {/* Overall Rating + Readiness */}
            <div className="flex flex-col sm:flex-row gap-4">
              <div className="flex-1 rounded-lg border bg-card p-4 space-y-2">
                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Overall Predicted Rating</p>
                <RatingBadge rating={report.overallRating} className="text-base px-3 py-1" />
              </div>
              <div className="flex-1 rounded-lg border bg-card p-4 space-y-2">
                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Inspection Readiness</p>
                <span className={cn("inline-flex items-center rounded-full border px-3 py-1 text-sm font-semibold", READINESS_COLORS[report.inspectionReadiness] ?? "text-muted-foreground bg-muted border-border")}>
                  {report.inspectionReadiness}
                </span>
                <p className="text-xs text-muted-foreground leading-relaxed">{report.inspectionReadinessExplanation}</p>
              </div>
            </div>

            {/* Overall Summary */}
            <div className="rounded-lg border bg-card p-4 space-y-2">
              <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Executive Summary</p>
              <p className="text-sm text-foreground leading-relaxed">{report.overallSummary}</p>
            </div>

            {/* Domain Summaries */}
            <div className="space-y-3">
              <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Domain-by-Domain Analysis</p>
              <div className="grid gap-3 sm:grid-cols-2">
                {report.domainSummaries.map((d) => (
                  <div key={d.domainName} className="rounded-lg border bg-card p-4 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-sm">{d.domainName}</span>
                      <RatingBadge rating={d.predictedRating} variant="dot" />
                    </div>
                    <p className="text-xs text-muted-foreground leading-relaxed">{d.summary}</p>
                  </div>
                ))}
              </div>
            </div>

            {/* Strengths + Improvements side by side */}
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="rounded-lg border bg-emerald-50 border-emerald-200 p-4 space-y-2">
                <div className="flex items-center gap-2">
                  <TrendingUp className="w-4 h-4 text-emerald-600 shrink-0" />
                  <p className="text-xs font-semibold uppercase tracking-wide text-emerald-700">Key Strengths</p>
                </div>
                <ul className="space-y-1.5">
                  {report.keyStrengths.map((s, i) => (
                    <li key={i} className="flex items-start gap-2 text-xs text-emerald-800">
                      <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5 text-emerald-500" />
                      {s}
                    </li>
                  ))}
                </ul>
              </div>

              <div className="rounded-lg border bg-amber-50 border-amber-200 p-4 space-y-2">
                <div className="flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                  <p className="text-xs font-semibold uppercase tracking-wide text-amber-700">Priority Improvements</p>
                </div>
                <ul className="space-y-1.5">
                  {report.priorityImprovements.map((s, i) => (
                    <li key={i} className="flex items-start gap-2 text-xs text-amber-800">
                      <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber-500" />
                      {s}
                    </li>
                  ))}
                </ul>
              </div>
            </div>

          </div>
        </ScrollArea>
      </DialogContent>
    </Dialog>
  );
}

export default function Dashboard() {
  const features = useFeatures();
  const [reportOpen, setReportOpen] = useState(false);
  const [selectedReport, setSelectedReport] = useState<ReadinessReport | null>(null);
  const queryClient = useQueryClient();
  const { data: summary, isLoading, error } = useGetDashboardSummary({
    query: { queryKey: getGetDashboardSummaryQueryKey() }
  });
  const { data: reportHistory, isLoading: isLoadingHistory } = useListReadinessReports();
  const { mutate: generateReport, isPending: isGenerating } = useSuggestOverallRating();

  if (isLoading) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-10 w-48" />
        <div className="grid gap-6 md:grid-cols-4">
          {[1, 2, 3, 4].map(i => <Skeleton key={i} className="h-32" />)}
        </div>
        <Skeleton className="h-64" />
      </div>
    );
  }

  if (error || !summary) {
    return <div className="text-destructive">Failed to load dashboard</div>;
  }

  const completionRate = summary.totalKloes > 0 ? Math.round((summary.ratedKloes / summary.totalKloes) * 100) : 0;

  function handleGenerateReport() {
    generateReport(undefined, {
      onSuccess: (report) => {
        void queryClient.invalidateQueries({ queryKey: getListReadinessReportsQueryKey() });
        setSelectedReport(report);
        setReportOpen(true);
      },
    });
  }

  return (
    <div className="space-y-8">
      {selectedReport && (
        <ReadinessReportDialog
          report={selectedReport}
          open={reportOpen}
          onClose={() => {
            setReportOpen(false);
            setSelectedReport(null);
          }}
        />
      )}

      <div className="flex items-end justify-between gap-4 flex-wrap">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Compliance Command Centre</h1>
          <p className="text-muted-foreground mt-2">Overview of Unique Homecare's current CQC compliance status.</p>
        </div>
        <div className="flex flex-col sm:flex-row items-end sm:items-center gap-3">
          {features.ai && (
          <Button
            onClick={handleGenerateReport}
            disabled={isGenerating}
            variant="default"
            className="shrink-0"
          >
            <FileBarChart className="w-4 h-4 mr-2" />
            {isGenerating ? "Generating Report…" : "Generate Report"}
          </Button>
          )}
          <div className="flex flex-col items-end">
            <span className="text-sm font-medium text-muted-foreground mb-1">Expected Self-Assessment</span>
            <RatingBadge rating={summary.overallRating} className="text-lg px-4 py-1" />
          </div>
        </div>
      </div>

      <GettingStartedGuide />

      <Card data-testid="expected-rating-explanation">
        <CardHeader>
          <CardTitle>Expected self-assessment</CardTitle>
          <CardDescription>
            A transparent roll-up of the current KLOE ratings. It is not an official CQC judgement.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="text-sm leading-relaxed" data-testid="expected-rating-summary">
            {summary.expectedRatingExplanation.summary}
          </p>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-md border p-3">
              <p className="text-xs text-muted-foreground">Rated Good</p>
              <p className="mt-1 font-semibold">{summary.expectedRatingExplanation.goodKloeCodes.length}</p>
              {summary.expectedRatingExplanation.goodKloeCodes.length > 0 && (
                <p className="mt-1 text-xs text-muted-foreground break-words">
                  {summary.expectedRatingExplanation.goodKloeCodes.slice(0, 8).join(", ")}
                  {summary.expectedRatingExplanation.goodKloeCodes.length > 8
                    ? ` +${summary.expectedRatingExplanation.goodKloeCodes.length - 8} more`
                    : ""}
                </p>
              )}
            </div>
            <div className="rounded-md border p-3">
              <p className="text-xs text-muted-foreground">Unrated KLOEs</p>
              <p className="mt-1 font-semibold">{summary.expectedRatingExplanation.unratedKloeCodes.length}</p>
              {summary.expectedRatingExplanation.unratedKloeCodes.length > 0 && (
                <p className="mt-1 text-xs text-muted-foreground break-words">
                  {summary.expectedRatingExplanation.unratedKloeCodes.slice(0, 8).join(", ")}
                  {summary.expectedRatingExplanation.unratedKloeCodes.length > 8
                    ? ` +${summary.expectedRatingExplanation.unratedKloeCodes.length - 8} more`
                    : ""}
                </p>
              )}
            </div>
            <div className="rounded-md border p-3">
              <p className="text-xs text-muted-foreground">KLOEs without linked evidence</p>
              <p className="mt-1 font-semibold">{summary.expectedRatingExplanation.evidenceThinKloeCodes.length}</p>
              {summary.expectedRatingExplanation.evidenceThinKloeCodes.length > 0 && (
                <p className="mt-1 text-xs text-muted-foreground break-words">
                  {summary.expectedRatingExplanation.evidenceThinKloeCodes.slice(0, 8).join(", ")}
                  {summary.expectedRatingExplanation.evidenceThinKloeCodes.length > 8
                    ? ` +${summary.expectedRatingExplanation.evidenceThinKloeCodes.length - 8} more`
                    : ""}
                </p>
              )}
            </div>
            <div className="rounded-md border p-3">
              <p className="text-xs text-muted-foreground">Open actions</p>
              <p className="mt-1 font-semibold">{summary.expectedRatingExplanation.openActionCount}</p>
              {summary.expectedRatingExplanation.openActionsByKloe.length > 0 && (
                <p className="mt-1 text-xs text-muted-foreground break-words">
                  {summary.expectedRatingExplanation.openActionsByKloe
                    .slice(0, 8)
                    .map((item) => `${item.kloeCode} (${item.count})`)
                    .join(", ")}
                  {summary.expectedRatingExplanation.openActionsByKloe.length > 8
                    ? ` +${summary.expectedRatingExplanation.openActionsByKloe.length - 8} more`
                    : ""}
                </p>
              )}
            </div>
          </div>

          {summary.expectedRatingExplanation.belowGoodKloeCodes.length > 0 && (
            <p className="text-sm text-amber-700 dark:text-amber-400" data-testid="expected-rating-below-good">
              Below Good: {summary.expectedRatingExplanation.belowGoodKloeCodes.slice(0, 12).join(", ")}
              {summary.expectedRatingExplanation.belowGoodKloeCodes.length > 12
                ? ` +${summary.expectedRatingExplanation.belowGoodKloeCodes.length - 12} more`
                : ""}
            </p>
          )}

          <p className="text-xs text-muted-foreground" data-testid="expected-rating-caveat">
            {summary.expectedRatingExplanation.caveat}
          </p>
        </CardContent>
      </Card>

      <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-sm font-medium">KLOEs Evaluated</CardTitle>
            <Activity className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{summary.ratedKloes} <span className="text-sm font-normal text-muted-foreground">/ {summary.totalKloes}</span></div>
            <p className="text-xs text-muted-foreground mt-1">
              {completionRate}% completion rate
            </p>
          </CardContent>
        </Card>
        
        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-sm font-medium">Good / Outstanding</CardTitle>
            <CheckCircle2 className="h-4 w-4 text-emerald-500" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{summary.goodCount + summary.outstandingCount}</div>
            <p className="text-xs text-muted-foreground mt-1">
              KLOEs meeting target
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-sm font-medium">Requires Attention</CardTitle>
            <ShieldAlert className="h-4 w-4 text-amber-500" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{summary.requiresImprovementCount + summary.inadequateCount}</div>
            <p className="text-xs text-muted-foreground mt-1">
              Below standard
            </p>
          </CardContent>
        </Card>

        <Card className={summary.overdueActionsCount > 0 ? "border-rose-200 bg-rose-50/50 dark:bg-rose-950/10 dark:border-rose-900" : ""}>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-sm font-medium">Open Actions</CardTitle>
            <AlertCircle className={summary.overdueActionsCount > 0 ? "h-4 w-4 text-rose-500" : "h-4 w-4 text-muted-foreground"} />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{summary.openActionsCount}</div>
            <p className={summary.overdueActionsCount > 0 ? "text-xs text-rose-600 dark:text-rose-400 mt-1 font-medium" : "text-xs text-muted-foreground mt-1"}>
              {summary.overdueActionsCount} overdue
            </p>
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
        <Card className="col-span-2">
          <CardHeader className="flex flex-row items-center justify-between">
            <div>
              <CardTitle>Key Question Domains</CardTitle>
              <CardDescription>RAG status across the 5 domains</CardDescription>
            </div>
            <Link href="/kloes">
              <Button variant="outline" size="sm">View All KLOEs <ArrowRight className="ml-2 w-4 h-4" /></Button>
            </Link>
          </CardHeader>
          <CardContent>
            <div className="space-y-6">
              {summary.domains.map(domain => (
                <div key={domain.id} className="flex items-center gap-4">
                  <div className="w-32">
                    <div className="font-semibold">{domain.name}</div>
                    <div className="text-xs text-muted-foreground">
                      {domain.kloeCount} KLOEs · {domain.outstandingCount} Outstanding · {domain.goodCount} Good
                      {domain.unratedCount > 0 ? ` · ${domain.unratedCount} unrated` : ""}
                    </div>
                  </div>
                  <div className="flex-1 flex h-4 rounded-full overflow-hidden bg-slate-100 dark:bg-slate-800">
                    {domain.greenCount > 0 && <div style={{ width: `${(domain.greenCount / domain.kloeCount) * 100}%` }} className="bg-emerald-500" title={`${domain.greenCount} Good/Outstanding`} />}
                    {domain.amberCount > 0 && <div style={{ width: `${(domain.amberCount / domain.kloeCount) * 100}%` }} className="bg-amber-500" title={`${domain.amberCount} Requires Improvement`} />}
                    {domain.redCount > 0 && <div style={{ width: `${(domain.redCount / domain.kloeCount) * 100}%` }} className="bg-rose-500" title={`${domain.redCount} Inadequate`} />}
                  </div>
                  <div className="w-36 text-right">
                    <div className="flex flex-col items-end gap-1">
                      <RatingBadge rating={domain.rating} variant="dot" />
                      <span className="text-[11px] text-muted-foreground">
                        {domain.evidenceThinKloeCount} no linked evidence · {domain.openActionCount} open actions
                      </span>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Recent Audits</CardTitle>
            <CardDescription>Latest inspection and evidence-review records</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="space-y-4">
              {summary.recentAudits.length > 0 ? summary.recentAudits.map(audit => (
                <div key={audit.id} className="flex flex-col gap-1 border-b border-border pb-4 last:border-0 last:pb-0">
                  <div className="flex items-center justify-between">
                    <span className="font-medium">{audit.title}</span>
                    {audit.recordKind !== "ai_evidence_review" && <RatingBadge rating={audit.overallRating} variant="solid" className="text-xs px-2 py-0.5" />}
                  </div>
                  <div className="flex items-center justify-between text-xs text-muted-foreground">
                    <span>{audit.recordKind === "ai_evidence_review" ? "AI evidence review · not an inspection" :
                      audit.auditDate ? format(new Date(audit.auditDate), "dd MMM yyyy") : "Date not recorded"}</span>
                    <span>{audit.conductedBy}</span>
                  </div>
                </div>
              )) : (
                <div className="text-sm text-muted-foreground py-4 text-center">No recent audits found.</div>
              )}
            </div>
            <div className="mt-6">
              <Link href="/audits" className="w-full">
                <Button variant="secondary" className="w-full">Manage Audits</Button>
              </Link>
            </div>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Report History</CardTitle>
          <CardDescription>Saved readiness reports to help track your continuous improvement journey</CardDescription>
        </CardHeader>
        <CardContent>
          {isLoadingHistory ? (
            <div className="space-y-3">
              {[1, 2, 3].map((item) => <Skeleton key={item} className="h-12 w-full" />)}
            </div>
          ) : reportHistory && reportHistory.length > 0 ? (
            <div className="space-y-2">
              {reportHistory.map((report) => (
                <button
                  key={report.id}
                  type="button"
                  onClick={() => {
                    setSelectedReport(report);
                    setReportOpen(true);
                  }}
                  className="flex w-full items-center justify-between gap-4 rounded-lg border p-3 text-left transition-colors hover:border-primary/40 hover:bg-muted/30"
                >
                  <div className="min-w-0">
                    <p className="font-medium">Readiness report</p>
                    <p className="text-xs text-muted-foreground">{format(new Date(report.createdAt), "dd MMM yyyy, HH:mm")}</p>
                  </div>
                  <RatingBadge rating={report.overallRating} variant="solid" className="shrink-0 text-xs px-2 py-0.5" />
                </button>
              ))}
            </div>
          ) : (
            <div className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
              No saved reports yet. Generate a report to start tracking progress.
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
