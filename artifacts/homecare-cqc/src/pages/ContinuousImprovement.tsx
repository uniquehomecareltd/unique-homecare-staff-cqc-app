import React, { useState, useMemo, useEffect } from "react";
import { format, isBefore, startOfDay, parseISO, isSameMonth } from "date-fns";
import { 
  Search, Plus, Trash2, Edit2, Copy, Check, FileText, 
  AlertCircle, CheckCircle2, TrendingUp, Lightbulb,
  Activity, ArrowUpRight
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from "@/components/ui/dialog";
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from "@/components/ui/select";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { NarrativeAssist } from "@/components/NarrativeAssist";
import { useToast } from "@/hooks/use-toast";
import { useQueryClient } from "@tanstack/react-query";
import {
  useListImprovements,
  getListImprovementsQueryKey,
  useCreateImprovement,
  useUpdateImprovement,
  useDeleteImprovement,
  useListKloes,
  useListEvidence,
  Improvement,
  ImprovementInput,
  Kloe,
  Evidence,
} from "@workspace/api-client-react";

// Types & Constants
const SOURCES = [
  "Audit", "Complaint", "Incident", "Supervision", "Client feedback", 
  "Relative feedback", "Staff suggestion", "Research / best practice", 
  "CQC learning", "Safeguarding", "Other"
];

const STATUSES = ["Open", "Monitoring", "Completed"];
type ImprovementFormData = Omit<Partial<ImprovementInput>, "source"> & { source: string };

function StatusBadge({ status }: { status: string }) {
  if (status === 'Completed') return <Badge variant="default" className="bg-emerald-500 hover:bg-emerald-600 text-white shadow-none border-transparent">Completed</Badge>;
  if (status === 'Monitoring') return <Badge variant="secondary" className="bg-blue-100 text-blue-800 hover:bg-blue-100 shadow-none border-transparent">Monitoring</Badge>;
  return <Badge variant="outline" className="shadow-none text-slate-700 bg-white">Open</Badge>;
}

export default function ContinuousImprovement() {
  const { data: records = [], isLoading, isError } = useListImprovements();
  const { data: kloes = [], isLoading: areKloesLoading, isError: isKloesError } = useListKloes();
  const { data: evidences = [], isLoading: isEvidenceLoading, isError: isEvidenceError } = useListEvidence();
  
  const queryClient = useQueryClient();
  const { toast } = useToast();

  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [sourceFilter, setSourceFilter] = useState<string>("all");
  const [overdueOnly, setOverdueOnly] = useState(false);
  const [selectedId, setSelectedId] = useState<number | null>(null);

  const [isRecordCreateOpen, setIsRecordCreateOpen] = useState(false);
  const [recordToEdit, setRecordToEdit] = useState<Improvement | null>(null);
  const [recordToDelete, setRecordToDelete] = useState<Improvement | null>(null);
  const [copiedId, setCopiedId] = useState<number | null>(null);

  const filteredRecords = useMemo(() => {
    return records.filter(r => {
      if (statusFilter !== "all" && r.status !== statusFilter) return false;
      if (sourceFilter !== "all" && r.source !== sourceFilter) return false;
      if (
        overdueOnly &&
        (
          r.status === "Completed" ||
          !r.targetReviewDate ||
          !isBefore(parseISO(r.targetReviewDate), startOfDay(new Date()))
        )
      ) return false;
      if (search) {
        const query = search.toLowerCase();
        return (
          r.title.toLowerCase().includes(query) ||
          r.source.toLowerCase().includes(query) ||
          (r.learning && r.learning.toLowerCase().includes(query)) ||
          (r.actionTaken && r.actionTaken.toLowerCase().includes(query)) ||
          r.impact.toLowerCase().includes(query) ||
          (r.responsiblePerson && r.responsiblePerson.toLowerCase().includes(query)) ||
          (r.kloeCode && r.kloeCode.toLowerCase().includes(query)) ||
          (r.kloeTitle && r.kloeTitle.toLowerCase().includes(query))
        );
      }
      return true;
    });
  }, [records, search, statusFilter, sourceFilter, overdueOnly]);

  const selectedRecord = useMemo(() => records.find(r => r.id === selectedId) || null, [records, selectedId]);

  const stats = useMemo(() => {
    let totalThisMonth = 0;
    let open = 0;
    let monitoring = 0;
    let completed = 0;
    let feedbackLed = 0;
    let staffLedCount = 0;
    let measurableCount = 0;
    let overdueCount = 0;
    const sourceCounts: Record<string, number> = {};

    const today = new Date();

    records.forEach(r => {
      if (isSameMonth(parseISO(r.identifiedDate), today)) {
        totalThisMonth++;
      }
      if (r.status === 'Open') open++;
      if (r.status === 'Monitoring') monitoring++;
      if (r.status === 'Completed') completed++;
      if (r.source === 'Client feedback' || r.source === 'Relative feedback') feedbackLed++;
      if (r.staffLed) staffLedCount++;
      if (r.impactMeasure && r.impactMeasure.trim().length > 0) measurableCount++;
      if (
        r.status !== "Completed" &&
        r.targetReviewDate &&
        isBefore(parseISO(r.targetReviewDate), startOfDay(today))
      ) overdueCount++;
      
      sourceCounts[r.source] = (sourceCounts[r.source] || 0) + 1;
    });

    const leadingSource = Object.entries(sourceCounts)
      .sort(([, a], [, b]) => b - a)[0]?.[0] ?? "No data yet";

    return { totalThisMonth, open, monitoring, completed, feedbackLed, staffLedCount, measurableCount, overdueCount, leadingSource };
  }, [records]);

  const deleteMutation = useDeleteImprovement({
    mutation: {
      onSuccess: () => {
        queryClient.invalidateQueries({ queryKey: getListImprovementsQueryKey() });
        toast({ title: "Improvement record deleted" });
        if (recordToDelete?.id === selectedId) setSelectedId(null);
        setRecordToDelete(null);
      },
      onError: () => {
        toast({
          title: "Could not delete improvement",
          description: "Please try again. The record has not been removed.",
          variant: "destructive",
        });
      }
    }
  });

  const handleCopySummary = (record: Improvement) => {
    if (record.evidenceIds.length > 0 && (isEvidenceLoading || isEvidenceError)) {
      toast({
        title: "Linked evidence is not ready",
        description: "Wait for the Evidence Library to load before copying this summary.",
        variant: "destructive",
      });
      return;
    }

    const lines = [
      "Evidence for CQC Summary",
      "-------------------------",
      `Improvement identified: ${format(parseISO(record.identifiedDate), "dd MMM yyyy")} - ${record.title}`,
      `Source: ${record.source}${record.staffLed ? ' (Staff-led)' : ''}`
    ];

    if (record.learning) lines.push(`What we learned: ${record.learning}`);
    if (record.actionTaken) lines.push(`Action: ${record.actionTaken}`);
    if (record.reviewResult) {
      lines.push(`Review: ${record.reviewResult}`);
    }
    if (record.targetReviewDate) lines.push(`Target review date: ${format(parseISO(record.targetReviewDate), "dd MMM yyyy")}`);
    lines.push(`${record.status === "Completed" ? "Outcome" : "Impact so far"}: ${record.impact}`);
    if (record.impactMeasure) lines.push(`Impact measure: ${record.impactMeasure}`);
    if (record.learningShared) lines.push(`How learning was shared: ${record.learningShared}`);
    if (record.kloeCode && record.kloeTitle) lines.push(`CQC statement: ${record.kloeCode} - ${record.kloeTitle}`);
    
    if (record.evidenceIds && record.evidenceIds.length > 0) {
      const linked = evidences.filter(e => record.evidenceIds.includes(e.id));
      if (linked.length > 0) {
        lines.push(`Evidence: ${linked.map(e => `${e.title} (${e.evidenceType})`).join(', ')}`);
      }
    }

    navigator.clipboard.writeText(lines.join('\n'))
      .then(() => {
        setCopiedId(record.id);
        toast({ title: "Copied to clipboard" });
        setTimeout(() => setCopiedId(null), 2000);
      })
      .catch(() => {
        toast({
          title: "Could not copy summary",
          description: "Your browser blocked clipboard access. Please try again.",
          variant: "destructive",
        });
      });
  };

  if (isLoading) {
    return (
      <div className="flex items-center justify-center h-full">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary" />
      </div>
    );
  }

  if (isError) {
    return (
      <div className="p-6 max-w-[1600px] mx-auto">
        <Card className="border-red-200 bg-red-50">
          <CardContent className="p-6">
            <h1 className="text-lg font-semibold text-red-900">Continuous Improvement could not be loaded</h1>
            <p className="mt-1 text-sm text-red-700">Please refresh the page or try again shortly.</p>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="p-6 max-w-[1600px] mx-auto space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 tracking-tight">Continuous Improvement</h1>
          <p className="text-sm text-slate-500 mt-1">Manage innovation, track progress, and gather inspection-ready evidence.</p>
        </div>
        <Button onClick={() => setIsRecordCreateOpen(true)} className="shadow-sm bg-primary text-primary-foreground hover:bg-primary/90">
          <Plus className="w-4 h-4 mr-2" /> Add Improvement
        </Button>
      </div>

      {(isKloesError || isEvidenceError) && (
        <Card className="border-amber-200 bg-amber-50">
          <CardContent className="p-4 text-sm text-amber-900">
            Some linked CQC or Evidence Library options could not be loaded. Existing records remain available, but adding new links is temporarily limited.
          </CardContent>
        </Card>
      )}

      <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-8 gap-4">
        <Card className="shadow-sm border-slate-200">
          <CardContent className="p-4">
            <p className="text-xs font-medium text-slate-500 uppercase tracking-wider mb-1">New This Month</p>
            <p className="text-2xl font-bold text-slate-900">{stats.totalThisMonth}</p>
          </CardContent>
        </Card>
        <Card className="shadow-sm border-slate-200">
          <CardContent className="p-4">
            <p className="text-xs font-medium text-slate-500 uppercase tracking-wider mb-1">Open / Monitor</p>
            <p className="text-2xl font-bold text-slate-900">{stats.open} <span className="text-slate-400 font-normal text-lg">/ {stats.monitoring}</span></p>
          </CardContent>
        </Card>
        <Card className="shadow-sm border-slate-200">
          <CardContent className="p-4">
            <p className="text-xs font-medium text-slate-500 uppercase tracking-wider mb-1">Completed</p>
            <p className="text-2xl font-bold text-emerald-600 flex items-center gap-2">
              {stats.completed} <CheckCircle2 className="w-4 h-4" />
            </p>
          </CardContent>
        </Card>
        <Card className="shadow-sm border-slate-200">
          <CardContent className="p-4">
            <p className="text-xs font-medium text-slate-500 uppercase tracking-wider mb-1">Measurable</p>
            <p className="text-2xl font-bold text-slate-900 flex items-center gap-2">
              {stats.measurableCount} <Activity className="w-4 h-4 text-blue-500" />
            </p>
          </CardContent>
        </Card>
        <Card className="shadow-sm border-slate-200">
          <CardContent className="p-4">
            <p className="text-xs font-medium text-slate-500 uppercase tracking-wider mb-1">Feedback-Led</p>
            <p className="text-2xl font-bold text-slate-900">{stats.feedbackLed}</p>
          </CardContent>
        </Card>
        <Card className="shadow-sm border-slate-200">
          <CardContent className="p-4">
            <p className="text-xs font-medium text-slate-500 uppercase tracking-wider mb-1">Staff-Led</p>
            <p className="text-2xl font-bold text-slate-900 flex items-center gap-2">
              {stats.staffLedCount} <Lightbulb className="w-4 h-4 text-amber-500" />
            </p>
          </CardContent>
        </Card>
        <Card
          className={`shadow-sm cursor-pointer transition-colors ${overdueOnly ? "border-red-400 bg-red-50" : "border-slate-200 hover:border-red-200"}`}
          onClick={() => setOverdueOnly((current) => !current)}
        >
          <CardContent className="p-4">
            <p className="text-xs font-medium text-slate-500 uppercase tracking-wider mb-1">Overdue Review</p>
            <p className="text-2xl font-bold text-red-600 flex items-center gap-2">
              {stats.overdueCount} <AlertCircle className="w-4 h-4" />
            </p>
          </CardContent>
        </Card>
        <Card className="shadow-sm border-slate-200">
          <CardContent className="p-4">
            <p className="text-xs font-medium text-slate-500 uppercase tracking-wider mb-1">Top Theme</p>
            <p className="text-lg font-bold text-slate-900 truncate leading-snug">{stats.leadingSource}</p>
          </CardContent>
        </Card>
      </div>

      <div className="flex flex-col md:flex-row gap-6 items-start h-[calc(100vh-18rem)] min-h-[600px]">
        {/* Left Pane: List */}
        <div className="w-full md:w-[35%] flex flex-col bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden h-full">
          <div className="p-4 border-b border-slate-100 space-y-3 bg-slate-50/50">
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
              <Input 
                placeholder="Search improvements..." 
                className="pl-9 bg-white border-slate-200 shadow-sm" 
                value={search} 
                onChange={e => setSearch(e.target.value)} 
              />
            </div>
            <div className="flex gap-2">
              <Select value={statusFilter} onValueChange={setStatusFilter}>
                <SelectTrigger className="bg-white"><SelectValue placeholder="All Statuses" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Statuses</SelectItem>
                  <SelectItem value="Open">Open</SelectItem>
                  <SelectItem value="Monitoring">Monitoring</SelectItem>
                  <SelectItem value="Completed">Completed</SelectItem>
                </SelectContent>
              </Select>
              <Select value={sourceFilter} onValueChange={setSourceFilter}>
                <SelectTrigger className="bg-white"><SelectValue placeholder="All Sources" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Sources</SelectItem>
                  {SOURCES.map(s => <SelectItem key={s} value={s}>{s}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          </div>
          
          <div className="flex-1 overflow-y-auto">
            {filteredRecords.length === 0 ? (
              <div className="p-8 text-center text-slate-500 text-sm">
                No improvement records found.
              </div>
            ) : (
              filteredRecords.map(r => {
                const isOverdue = r.status !== 'Completed' && r.targetReviewDate && isBefore(parseISO(r.targetReviewDate), startOfDay(new Date()));
                return (
                  <div 
                    key={r.id} 
                    onClick={() => setSelectedId(r.id)}
                    className={`p-4 border-b border-slate-100 cursor-pointer transition-colors ${selectedId === r.id ? 'bg-primary/5 border-l-2 border-l-primary' : 'hover:bg-slate-50 border-l-2 border-l-transparent'}`}
                  >
                    <div className="flex justify-between items-start mb-1.5 gap-2">
                      <span className={`font-medium text-sm line-clamp-1 ${selectedId === r.id ? 'text-primary font-semibold' : 'text-slate-900'}`}>
                        {r.title}
                      </span>
                      <StatusBadge status={r.status} />
                    </div>
                    <div className="flex items-center text-xs text-slate-500 mt-1 space-x-2">
                      <span className="truncate max-w-[120px] font-medium text-slate-600 bg-slate-100 px-1.5 py-0.5 rounded">{r.source}</span>
                      <span>•</span>
                      <span>{format(parseISO(r.identifiedDate), "MMM yyyy")}</span>
                      {isOverdue && (
                        <>
                          <span>•</span>
                          <span className="text-red-500 font-medium flex items-center"><AlertCircle className="w-3 h-3 mr-1"/> Overdue</span>
                        </>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Right Pane: Detail */}
        <div className="w-full md:w-[65%] flex flex-col bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden h-full relative">
          {selectedRecord ? (
            <div className="flex-1 overflow-y-auto p-6 space-y-6">
              <div className="flex justify-between items-start gap-4">
                <div>
                  <div className="flex items-center gap-2 mb-3">
                    <StatusBadge status={selectedRecord.status} />
                    <Badge variant="outline" className="shadow-none text-slate-600 bg-slate-50 border-slate-200">
                      {selectedRecord.source}
                    </Badge>
                    {selectedRecord.staffLed && (
                      <Badge variant="outline" className="shadow-none text-amber-700 bg-amber-50 border-amber-200">
                        Staff-Led
                      </Badge>
                    )}
                    {selectedRecord.kloeCode && (
                      <Badge variant="outline" className="shadow-none text-indigo-700 bg-indigo-50 border-indigo-200">
                        {selectedRecord.kloeCode}
                      </Badge>
                    )}
                  </div>
                  <h2 className="text-2xl font-bold text-slate-900 leading-tight">{selectedRecord.title}</h2>
                  <p className="text-sm text-slate-500 mt-1">
                    Identified {format(parseISO(selectedRecord.identifiedDate), "d MMMM yyyy")}
                    {selectedRecord.responsiblePerson ? ` • Managed by ${selectedRecord.responsiblePerson}` : ""}
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <Button variant="outline" size="sm" onClick={() => handleCopySummary(selectedRecord)} className="shadow-sm">
                    {copiedId === selectedRecord.id ? <Check className="w-4 h-4 mr-2 text-emerald-500" /> : <Copy className="w-4 h-4 mr-2" />}
                    CQC Summary
                  </Button>
                  <Button variant="outline" size="sm" onClick={() => { setRecordToEdit(selectedRecord); setIsRecordCreateOpen(true); }} className="shadow-sm">
                    <Edit2 className="w-4 h-4 mr-2" /> Edit
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label="Delete improvement record"
                    className="text-destructive hover:bg-destructive/10"
                    onClick={() => setRecordToDelete(selectedRecord)}
                  >
                    <Trash2 className="w-4 h-4" />
                  </Button>
                </div>
              </div>

              {/* The prominent "Impact" block */}
              <div className="bg-primary/5 border border-primary/20 rounded-xl p-5 shadow-sm">
                <h3 className="text-sm font-bold text-primary mb-2 flex items-center gap-2 uppercase tracking-wider">
                  <TrendingUp className="w-4 h-4" /> What Improved? (Impact)
                </h3>
                <p className="text-slate-800 leading-relaxed font-medium">
                  {selectedRecord.impact}
                </p>
                {selectedRecord.impactMeasure && (
                  <div className="mt-4 pt-4 border-t border-primary/10">
                    <h4 className="text-xs font-semibold text-primary/80 uppercase tracking-wider mb-1">Measurable Outcome</h4>
                    <p className="text-sm text-slate-700">{selectedRecord.impactMeasure}</p>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <div className="space-y-5">
                  {selectedRecord.learning && (
                    <div>
                      <h3 className="text-sm font-bold text-slate-900 mb-2">What We Learned</h3>
                      <div className="text-sm text-slate-700 bg-slate-50 p-3 rounded-lg border border-slate-100">
                        {selectedRecord.learning}
                      </div>
                    </div>
                  )}
                  {selectedRecord.actionTaken && (
                    <div>
                      <h3 className="text-sm font-bold text-slate-900 mb-2">Action Taken</h3>
                      <div className="text-sm text-slate-700 bg-slate-50 p-3 rounded-lg border border-slate-100">
                        {selectedRecord.actionTaken}
                      </div>
                    </div>
                  )}
                </div>

                <div className="space-y-5">
                  <div className="bg-slate-50 p-4 rounded-lg border border-slate-100 space-y-4">
                    <div>
                      <h3 className="text-xs font-bold text-slate-500 uppercase tracking-wider mb-1">Review & Status</h3>
                      <div className="text-sm text-slate-900">
                        {selectedRecord.targetReviewDate ? (
                          <div className="flex items-center gap-2">
                            <span className="font-medium">Target:</span> {format(parseISO(selectedRecord.targetReviewDate), "d MMM yyyy")}
                            {selectedRecord.status !== 'Completed' && isBefore(parseISO(selectedRecord.targetReviewDate), startOfDay(new Date())) && (
                              <Badge variant="destructive" className="text-[10px] py-0 h-4 shadow-none">Overdue</Badge>
                            )}
                          </div>
                        ) : "No review date set."}
                      </div>
                      {selectedRecord.reviewResult && (
                        <div className="mt-2 text-sm text-slate-700 border-l-2 border-slate-300 pl-2">
                          <span className="font-medium text-slate-900">Result:</span> {selectedRecord.reviewResult}
                        </div>
                      )}
                    </div>
                    
                    {selectedRecord.learningShared && (
                      <div>
                        <h3 className="text-xs font-bold text-slate-500 uppercase tracking-wider mb-1">How Learning Was Shared</h3>
                        <div className="text-sm text-slate-900">{selectedRecord.learningShared}</div>
                      </div>
                    )}
                    
                    {selectedRecord.peopleInvolved && (
                      <div>
                        <h3 className="text-xs font-bold text-slate-500 uppercase tracking-wider mb-1">People Involved</h3>
                        <div className="text-sm text-slate-900">{selectedRecord.peopleInvolved}</div>
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {selectedRecord.evidenceIds && selectedRecord.evidenceIds.length > 0 && (
                <div className="pt-4 border-t border-slate-100">
                  <h3 className="text-sm font-bold text-slate-900 mb-3 flex items-center gap-2">
                    <FileText className="w-4 h-4 text-slate-400" /> Linked Evidence
                  </h3>
                  <div className="flex flex-wrap gap-2">
                    {evidences.filter(e => selectedRecord.evidenceIds.includes(e.id)).map(e => (
                      <div key={e.id} className="flex items-center gap-2 bg-slate-50 border border-slate-200 rounded-md px-3 py-1.5 text-sm">
                        <FileText className="w-3.5 h-3.5 text-slate-400" />
                        <span className="font-medium text-slate-700">{e.title}</span>
                        <span className="text-slate-400 text-xs">({e.evidenceType})</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="flex-1 flex flex-col items-center justify-center p-12 text-slate-400 text-center bg-slate-50/50">
              <div className="w-16 h-16 rounded-full bg-slate-100 flex items-center justify-center mb-4 border border-slate-200">
                <ArrowUpRight className="w-8 h-8 text-slate-300" />
              </div>
              <h3 className="text-lg font-medium text-slate-600 mb-1">No improvement selected</h3>
              <p className="text-sm max-w-[250px]">Select a record from the list to view its details and generate a CQC summary.</p>
            </div>
          )}
        </div>
      </div>

      <RecordDialog 
        open={isRecordCreateOpen || !!recordToEdit} 
        onOpenChange={(open) => {
          if (!open) {
            setIsRecordCreateOpen(false);
            setRecordToEdit(null);
          }
        }} 
        record={recordToEdit} 
        kloes={kloes}
        evidences={evidences}
        linkedDataLoading={areKloesLoading || isEvidenceLoading}
        linkedDataError={isKloesError || isEvidenceError}
      />

      <Dialog open={!!recordToDelete} onOpenChange={(o) => !o && setRecordToDelete(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete Improvement Record</DialogTitle>
            <DialogDescription>
              Are you sure you want to delete this continuous improvement record? This will permanently remove the evidence from the register.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRecordToDelete(null)} disabled={deleteMutation.isPending}>Cancel</Button>
            <Button variant="destructive" onClick={() => recordToDelete && deleteMutation.mutate({ id: recordToDelete.id })} disabled={deleteMutation.isPending}>
              {deleteMutation.isPending ? "Deleting..." : "Delete Record"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

// --- Dialog Component ---

function RecordDialog({ 
  open, 
  onOpenChange, 
  record,
  kloes,
  evidences,
  linkedDataLoading,
  linkedDataError,
}: { 
  open: boolean, 
  onOpenChange: (o: boolean) => void, 
  record: Improvement | null,
  kloes: Kloe[],
  evidences: Evidence[],
  linkedDataLoading: boolean,
  linkedDataError: boolean,
}) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const isEdit = !!record;
  
  const [formData, setFormData] = useState<ImprovementFormData>({
    identifiedDate: format(new Date(), "yyyy-MM-dd"),
    title: "",
    source: "",
    impact: "",
    status: "Open",
    staffLed: false,
    evidenceIds: [],
    kloeId: null,
    learning: "",
    actionTaken: "",
    peopleInvolved: "",
    responsiblePerson: "",
    targetReviewDate: "",
    impactMeasure: "",
    reviewResult: "",
    learningShared: ""
  });

  useEffect(() => {
    if (open) {
      if (record) {
        setFormData({
          identifiedDate: record.identifiedDate,
          title: record.title,
          source: record.source,
          learning: record.learning || "",
          actionTaken: record.actionTaken || "",
          peopleInvolved: record.peopleInvolved || "",
          responsiblePerson: record.responsiblePerson || "",
          targetReviewDate: record.targetReviewDate || "",
          impact: record.impact,
          impactMeasure: record.impactMeasure || "",
          reviewResult: record.reviewResult || "",
          learningShared: record.learningShared || "",
          evidenceIds: record.evidenceIds || [],
          status: record.status as any,
          kloeId: record.kloeId || null,
          staffLed: record.staffLed
        });
      } else {
        setFormData({
          identifiedDate: format(new Date(), "yyyy-MM-dd"),
          title: "",
          source: "",
          impact: "",
          status: "Open",
          staffLed: false,
          evidenceIds: [],
          kloeId: null,
          learning: "",
          actionTaken: "",
          peopleInvolved: "",
          responsiblePerson: "",
          targetReviewDate: "",
          impactMeasure: "",
          reviewResult: "",
          learningShared: ""
        });
      }
    }
  }, [open, record]);

  const createMutation = useCreateImprovement({
    mutation: {
      onSuccess: () => {
        queryClient.invalidateQueries({ queryKey: getListImprovementsQueryKey() });
        toast({ title: "Improvement recorded successfully" });
        onOpenChange(false);
      },
      onError: () => {
        toast({
          title: "Could not save improvement",
          description: "Please check the form and try again.",
          variant: "destructive",
        });
      }
    }
  });

  const updateMutation = useUpdateImprovement({
    mutation: {
      onSuccess: () => {
        queryClient.invalidateQueries({ queryKey: getListImprovementsQueryKey() });
        toast({ title: "Improvement updated successfully" });
        onOpenChange(false);
      },
      onError: () => {
        toast({
          title: "Could not update improvement",
          description: "Your changes have not been saved. Please try again.",
          variant: "destructive",
        });
      }
    }
  });

  const isSubmitting = createMutation.isPending || updateMutation.isPending;
  const isValid = formData.title?.trim() && formData.source?.trim() && formData.impact?.trim() && formData.identifiedDate;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!isValid) return;

    const payload: ImprovementInput = {
      identifiedDate: formData.identifiedDate!,
      title: formData.title!.trim(),
      source: formData.source.trim() as ImprovementInput["source"],
      impact: formData.impact!.trim(),
      status: formData.status as any,
      staffLed: formData.staffLed || false,
      evidenceIds: formData.evidenceIds || [],
      kloeId: formData.kloeId || null,
      learning: formData.learning?.trim() || null,
      actionTaken: formData.actionTaken?.trim() || null,
      peopleInvolved: formData.peopleInvolved?.trim() || null,
      responsiblePerson: formData.responsiblePerson?.trim() || null,
      targetReviewDate: formData.targetReviewDate || null,
      impactMeasure: formData.impactMeasure?.trim() || null,
      reviewResult: formData.reviewResult?.trim() || null,
      learningShared: formData.learningShared?.trim() || null
    };

    if (isEdit && record) {
      updateMutation.mutate({ id: record.id, data: payload });
    } else {
      createMutation.mutate({ data: payload });
    }
  };

  const handleEvidenceToggle = (id: number) => {
    setFormData(prev => {
      const current = prev.evidenceIds || [];
      if (current.includes(id)) {
        return { ...prev, evidenceIds: current.filter(eid => eid !== id) };
      } else {
        return { ...prev, evidenceIds: [...current, id] };
      }
    });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{isEdit ? "Edit Improvement Record" : "Add Improvement Record"}</DialogTitle>
          <DialogDescription>
            Document learning, action taken, and measurable impact to demonstrate continuous improvement.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-6 mt-2">
          
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label>Title / Topic *</Label>
              <Input required value={formData.title} onChange={e => setFormData({ ...formData, title: e.target.value })} placeholder="e.g. Revised medication charting" />
            </div>
            <div className="space-y-2">
              <Label>Date Identified *</Label>
              <Input type="date" required value={formData.identifiedDate} onChange={e => setFormData({ ...formData, identifiedDate: e.target.value })} />
            </div>
            
            <div className="space-y-2">
              <Label>Source *</Label>
              <Select value={formData.source} onValueChange={v => setFormData({ ...formData, source: v })}>
                <SelectTrigger><SelectValue placeholder="Select source" /></SelectTrigger>
                <SelectContent>
                  {SOURCES.map(s => <SelectItem key={s} value={s}>{s}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label>Status *</Label>
              <Select value={formData.status as string} onValueChange={v => setFormData({ ...formData, status: v as any })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {STATUSES.map(s => <SelectItem key={s} value={s}>{s}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="bg-primary/5 p-4 rounded-lg border border-primary/20 space-y-4">
            <div className="space-y-2">
              <Label className="text-primary font-bold">What improved? (Impact) *</Label>
              <Textarea 
                required 
                className="min-h-[80px] border-primary/20 bg-white" 
                placeholder="Describe the tangible difference this made to clients, staff, or the service..."
                value={formData.impact} 
                onChange={e => setFormData({ ...formData, impact: e.target.value })} 
              />
              <NarrativeAssist label="What improved? (Impact)" value={formData.impact || ""} onApply={text => setFormData(f => ({ ...f, impact: text }))} />
            </div>
            <div className="space-y-2">
              <Label className="text-primary/80">Measurable Outcome / Data</Label>
              <Input 
                className="border-primary/20 bg-white" 
                placeholder="e.g. Medication errors reduced by 40% over 3 months"
                value={formData.impactMeasure || ""} 
                onChange={e => setFormData({ ...formData, impactMeasure: e.target.value })} 
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label>What we learned</Label>
              <Textarea value={formData.learning || ""} onChange={e => setFormData({ ...formData, learning: e.target.value })} className="h-20" />
              <NarrativeAssist label="What we learned" value={formData.learning || ""} onApply={text => setFormData(f => ({ ...f, learning: text }))} />
            </div>
            <div className="space-y-2">
              <Label>Action Taken</Label>
              <Textarea value={formData.actionTaken || ""} onChange={e => setFormData({ ...formData, actionTaken: e.target.value })} className="h-20" />
              <NarrativeAssist label="Action Taken" value={formData.actionTaken || ""} onApply={text => setFormData(f => ({ ...f, actionTaken: text }))} />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-4 border rounded-lg p-4 bg-slate-50/50">
              <h4 className="text-sm font-semibold text-slate-700">Review & Governance</h4>
              <div className="space-y-2">
                <Label>Responsible Person</Label>
                <Input value={formData.responsiblePerson || ""} onChange={e => setFormData({ ...formData, responsiblePerson: e.target.value })} />
              </div>
              <div className="space-y-2">
                <Label>Target Review Date</Label>
                <Input type="date" value={formData.targetReviewDate || ""} onChange={e => setFormData({ ...formData, targetReviewDate: e.target.value })} />
              </div>
              <div className="space-y-2">
                <Label>Review Result / Follow-up</Label>
                <Textarea value={formData.reviewResult || ""} onChange={e => setFormData({ ...formData, reviewResult: e.target.value })} className="h-16" />
                <NarrativeAssist label="Review Result / Follow-up" value={formData.reviewResult || ""} onApply={text => setFormData(f => ({ ...f, reviewResult: text }))} />
              </div>
            </div>

            <div className="space-y-4 border rounded-lg p-4 bg-slate-50/50">
              <h4 className="text-sm font-semibold text-slate-700">Culture & Sharing</h4>
              <div className="flex items-center space-x-2 pt-1 pb-3">
                <input 
                  type="checkbox" 
                  id="staffLed" 
                  className="rounded border-slate-300 text-primary focus:ring-primary h-4 w-4"
                  checked={formData.staffLed}
                  onChange={e => setFormData({ ...formData, staffLed: e.target.checked })}
                />
                <Label htmlFor="staffLed" className="font-medium cursor-pointer">Staff-led innovation</Label>
              </div>
              <div className="space-y-2">
                <Label>How learning was shared</Label>
                <Input placeholder="e.g. Team meeting, Memo, Training" value={formData.learningShared || ""} onChange={e => setFormData({ ...formData, learningShared: e.target.value })} />
              </div>
              <div className="space-y-2">
                <Label>People Involved</Label>
                <Input value={formData.peopleInvolved || ""} onChange={e => setFormData({ ...formData, peopleInvolved: e.target.value })} />
              </div>
            </div>
          </div>

          <div className="space-y-4 pt-2">
            {(linkedDataLoading || linkedDataError) && (
              <p className={`rounded-md border p-3 text-sm ${linkedDataError ? "border-amber-200 bg-amber-50 text-amber-900" : "border-slate-200 bg-slate-50 text-slate-600"}`}>
                {linkedDataError
                  ? "CQC and evidence links are temporarily unavailable. You can save the record without changing its existing links."
                  : "Loading CQC statements and Evidence Library records…"}
              </p>
            )}
            <div className="space-y-2">
              <Label>Link to CQC Statement (KLOE)</Label>
              <Select
                disabled={linkedDataLoading || linkedDataError}
                value={formData.kloeId?.toString() || "none"}
                onValueChange={v => setFormData({ ...formData, kloeId: v === "none" ? null : parseInt(v, 10) })}
              >
                <SelectTrigger>
                  <SelectValue placeholder="Select related CQC statement" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">None</SelectItem>
                  {kloes.map(k => (
                    <SelectItem key={k.id} value={k.id.toString()}>
                      {k.code} - {k.question.substring(0, 80)}{k.question.length > 80 ? '...' : ''}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label>Link Evidence Library Records</Label>
              <div className="border rounded-md max-h-[160px] overflow-y-auto p-2 bg-slate-50/50">
                {evidences.length === 0 ? (
                  <p className="text-sm text-slate-500 p-2 text-center">No evidence records available.</p>
                ) : (
                  <div className="space-y-1">
                    {evidences.map(e => (
                      <label key={e.id} className="flex items-start space-x-3 p-2 hover:bg-white rounded cursor-pointer transition-colors border border-transparent hover:border-slate-200">
                        <input 
                          type="checkbox" 
                          disabled={linkedDataLoading || linkedDataError}
                          className="mt-1 rounded border-slate-300 text-primary focus:ring-primary h-4 w-4"
                          checked={(formData.evidenceIds || []).includes(e.id)}
                          onChange={() => handleEvidenceToggle(e.id)}
                        />
                        <div className="flex flex-col">
                          <span className="text-sm font-medium text-slate-700">{e.title}</span>
                          <span className="text-xs text-slate-500">{e.kloeCode} • {e.evidenceType}</span>
                        </div>
                      </label>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>

        </form>
        <DialogFooter className="mt-6">
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={isSubmitting}>Cancel</Button>
          <Button onClick={handleSubmit} disabled={!isValid || isSubmitting}>
            {isSubmitting ? "Saving..." : "Save Record"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}