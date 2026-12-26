import React, { useState, useMemo, useEffect } from "react";
import { format, isSameMonth, parseISO } from "date-fns";
import {
  Search, Plus, Trash2, Edit2, Copy, Check, FileText,
  AlertCircle, CheckCircle2, TrendingUp, Activity, ArrowUpRight,
  HeartHandshake, Clock, Users, ShieldCheck, ListChecks,
  CalendarClock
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
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Checkbox } from "@/components/ui/checkbox";
import {
  useListResponsiveCareRecords,
  getListResponsiveCareRecordsQueryKey,
  useCreateResponsiveCareRecord,
  useUpdateResponsiveCareRecord,
  useDeleteResponsiveCareRecord,
  useListKloes,
  useListEvidence,
  ResponsiveCareRecord,
  ResponsiveCareInput,
  Kloe,
  Evidence,
  ResponsiveCareInputRaisedBy,
  ResponsiveCareInputTriggerType,
  ResponsiveCareInputStatus,
  ResponsiveCareInputImpactAreasItem,
  ResponsiveCareInputOutcomeDirection,
} from "@workspace/api-client-react";

const RAISED_BY_OPTIONS = ["Client", "Family", "Staff", "Professional", "Audit", "Other"] as const;
const TRIGGER_TYPE_OPTIONS = ["Client request", "Family feedback", "Deterioration", "Increased risk", "Changing circumstances", "Audit finding", "Other"] as const;
const IMPACT_AREAS_OPTIONS = ["Safety", "Continuity", "Independence", "Wellbeing", "Choice"] as const;
const STATUS_OPTIONS = ["Open", "Monitoring", "Completed"] as const;
const OUTCOME_DIRECTION_OPTIONS = ["Improved", "Maintained", "No change", "Deteriorated", "Not yet known"] as const;

function toDateInputValue(value: string | null | undefined) {
  return value ? value.slice(0, 10) : "";
}

type FormData = Omit<ResponsiveCareInput, "evidenceIds" | "impactAreas" | "kloeId"> & {
  evidenceIds: string[];
  impactAreas: ResponsiveCareInputImpactAreasItem[];
  kloeId: string;
};

function StatusBadge({ status }: { status: string }) {
  if (status === 'Completed') return <Badge variant="default" className="bg-emerald-500 hover:bg-emerald-600 text-white shadow-none border-transparent">Completed</Badge>;
  if (status === 'Monitoring') return <Badge variant="secondary" className="bg-blue-100 text-blue-800 hover:bg-blue-100 shadow-none border-transparent">Monitoring</Badge>;
  return <Badge variant="outline" className="shadow-none text-slate-700 bg-white">Open</Badge>;
}

export default function ResponsiveCare() {
  const [showArchived, setShowArchived] = useState(false);
  const { data: activeRecords = [], isLoading: activeLoading, isError: activeError } = useListResponsiveCareRecords(undefined, {
    query: { enabled: !showArchived },
  });
  const { data: recordsWithArchived = [], isLoading: archivedLoading, isError: archivedError } = useQuery<Array<ResponsiveCareRecord & { archived?: boolean }>>({
    queryKey: ["responsive-care-with-archived"],
    enabled: showArchived,
    queryFn: async () => {
      const res = await fetch(`${import.meta.env.BASE_URL}api/responsive-care?includeArchived=true`, { credentials: "include" });
      if (!res.ok) throw new Error("Failed to load responsive care records");
      return res.json();
    },
  });
  const records: Array<ResponsiveCareRecord & { archived?: boolean; misfiledHr?: boolean; misfiledNote?: string | null; misfiledByName?: string | null; misfiledAt?: string | null }> = showArchived ? recordsWithArchived : activeRecords;
  const isLoading = showArchived ? archivedLoading : activeLoading;
  const isError = showArchived ? archivedError : activeError;
  const { data: kloes = [], isLoading: areKloesLoading, isError: isKloesError } = useListKloes();
  const { data: evidences = [], isLoading: isEvidenceLoading, isError: isEvidenceError } = useListEvidence();

  const queryClient = useQueryClient();
  const { toast } = useToast();

  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [raisedByFilter, setRaisedByFilter] = useState<string>("all");
  const [triggerTypeFilter, setTriggerTypeFilter] = useState<string>("all");
  const [selectedId, setSelectedId] = useState<number | null>(() => {
    const raw = new URLSearchParams(window.location.search).get("record");
    const id = Number(raw);
    return raw && Number.isSafeInteger(id) && id > 0 ? id : null;
  });

  const [isRecordCreateOpen, setIsRecordCreateOpen] = useState(false);
  const [recordToEdit, setRecordToEdit] = useState<ResponsiveCareRecord | null>(null);
  const [recordToDelete, setRecordToDelete] = useState<ResponsiveCareRecord | null>(null);
  const [copiedId, setCopiedId] = useState<number | null>(null);
  const [flaggingBusy, setFlaggingBusy] = useState(false);

  async function setMisfiledFlag(recordId: number, flag: boolean) {
    let note: string | null = null;
    if (flag) {
      const entered = window.prompt(
        "Optional note for flagging this record as 'Misfiled — belongs in staff supervision/HR' (the original record will not be edited or deleted):",
        "Belongs in staff supervision / HR records",
      );
      if (entered === null) return;
      note = entered.trim() || null;
    }
    setFlaggingBusy(true);
    try {
      const res = await fetch(`${import.meta.env.BASE_URL}api/data-review/responsive_care/${recordId}/decision`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ decision: flag ? "misfiled_hr" : "restore", note }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || "Could not update flag.");
      }
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: getListResponsiveCareRecordsQueryKey() }),
        queryClient.invalidateQueries({ queryKey: ["responsive-care-with-archived"] }),
        queryClient.invalidateQueries({ queryKey: ["data-review"] }),
      ]);
      toast({
        title: flag ? "Flagged as misfiled (staff supervision/HR)" : "Misfiled flag removed",
        description: flag
          ? "Hidden from active Responsive Care evidence and excluded from whole-service AI review. Toggle 'Show archived / misfiled' to view or unflag."
          : "Record is active in Responsive Care again.",
      });
    } catch (err) {
      toast({ title: "Flag update failed", description: (err as Error).message, variant: "destructive" });
    } finally {
      setFlaggingBusy(false);
    }
  }

  const filteredRecords = useMemo(() => {
    return records.filter(r => {
      if (statusFilter !== "all" && r.status !== statusFilter) return false;
      if (raisedByFilter !== "all" && r.raisedBy !== raisedByFilter) return false;
      if (triggerTypeFilter !== "all" && r.triggerType !== triggerTypeFilter) return false;
      if (search) {
        const query = search.toLowerCase();
        return (
          r.clientName.toLowerCase().includes(query) ||
          r.requestIdentified.toLowerCase().includes(query) ||
          r.actionTaken.toLowerCase().includes(query) ||
          r.differenceMade.toLowerCase().includes(query) ||
          (r.responseSpeed && r.responseSpeed.toLowerCase().includes(query)) ||
          (r.decisionParticipants && r.decisionParticipants.toLowerCase().includes(query)) ||
          (r.kloeCode && r.kloeCode.toLowerCase().includes(query)) ||
          (r.kloeTitle && r.kloeTitle.toLowerCase().includes(query))
        );
      }
      return true;
    });
  }, [records, search, statusFilter, raisedByFilter, triggerTypeFilter]);

  const selectedRecord = useMemo(() => records.find(r => r.id === selectedId) || null, [records, selectedId]);
  const selectedEvidence = useMemo(
    () => selectedRecord ? evidences.filter((e) => selectedRecord.evidenceIds.includes(e.id)) : [],
    [selectedRecord, evidences],
  );
  const missingEvidenceCount = selectedRecord
    ? selectedRecord.evidenceIds.length - selectedEvidence.length
    : 0;

  const stats = useMemo(() => {
    let totalThisMonth = 0;
    let completed = 0;
    let monitoring = 0;
    let clientFamilyFeedback = 0;
    let deteriorationRisk = 0;
    let continuityMaintained = 0;
    let improvedSafetyEtc = 0;

    const today = new Date();

    records.forEach(r => {
      if (r.identifiedDate && isSameMonth(parseISO(r.identifiedDate), today)) {
        totalThisMonth++;
      }
      if (r.status === 'Completed') completed++;
      if (r.status === 'Monitoring') monitoring++;
      
      if (r.raisedBy === 'Client' || r.raisedBy === 'Family') clientFamilyFeedback++;
      if (r.triggerType === 'Deterioration' || r.triggerType === 'Increased risk') deteriorationRisk++;
      
      if (
        r.impactAreas.includes('Continuity') &&
        (r.outcomeDirection === "Improved" || r.outcomeDirection === "Maintained")
      ) continuityMaintained++;
      if (
        r.outcomeDirection === "Improved" &&
        r.impactAreas.some(area => ['Safety', 'Wellbeing', 'Choice', 'Independence'].includes(area))
      ) {
        improvedSafetyEtc++;
      }
    });

    return { totalThisMonth, completed, monitoring, clientFamilyFeedback, deteriorationRisk, continuityMaintained, improvedSafetyEtc };
  }, [records]);

  const deleteMutation = useDeleteResponsiveCareRecord({
    mutation: {
      onSuccess: () => {
        queryClient.invalidateQueries({ queryKey: getListResponsiveCareRecordsQueryKey() });
        toast({ title: "Record deleted" });
        if (recordToDelete?.id === selectedId) setSelectedId(null);
        setRecordToDelete(null);
      },
      onError: () => {
        toast({
          title: "Could not delete record",
          description: "Please try again. The record has not been removed.",
          variant: "destructive",
        });
      }
    }
  });

  const handleCopySummary = (record: ResponsiveCareRecord) => {
    if (record.evidenceIds.length > 0 && (isEvidenceLoading || isEvidenceError)) {
      toast({
        title: "Linked evidence is not ready",
        description: "Wait for the Evidence Library to load before copying this summary.",
        variant: "destructive",
      });
      return;
    }
    const linkedEvidence = evidences.filter((e) => record.evidenceIds.includes(e.id));
    if (linkedEvidence.length !== record.evidenceIds.length) {
      toast({
        title: "Linked evidence is incomplete",
        description: "Refresh the page or update this record before copying its CQC summary.",
        variant: "destructive",
      });
      return;
    }

    const lines = [
      "CQC Evidence Summary - Responsive Care",
      "--------------------------------------",
      `Client: ${record.clientName}`,
      `Identified Date: ${record.identifiedDate ? format(parseISO(record.identifiedDate), "dd MMM yyyy") : "Date not recorded"}`,
      `Status: ${record.status}`,
      `Outcome: ${record.outcomeDirection}`,
      `Impact Areas: ${record.impactAreas.length > 0 ? record.impactAreas.join(", ") : "None specified"}`,
      "",
      "What was identified:",
      record.requestIdentified,
      "",
      "What we did:",
      record.actionTaken,
      "",
      "How quickly we acted:",
      record.responseSpeed || "Not recorded",
      "",
      "What difference it made:",
      record.differenceMade
    ];

    if (record.kloeCode && record.kloeTitle) {
      lines.push("");
      lines.push(`CQC statement: ${record.kloeCode} - ${record.kloeTitle}`);
    }
    
    if (record.evidenceIds && record.evidenceIds.length > 0) {
      if (linkedEvidence.length > 0) {
        lines.push("");
        lines.push(`Evidence: ${linkedEvidence.map(e => `${e.title} (${e.evidenceType})`).join(', ')}`);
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
            <h1 className="text-lg font-semibold text-red-900">Responsive Care records could not be loaded</h1>
            <p className="mt-1 text-sm text-red-700">Please refresh the page or try again shortly.</p>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-[1600px] min-w-0 space-y-6 sm:p-6">
      <div className="flex flex-col items-stretch justify-between gap-4 sm:flex-row sm:items-center">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold text-slate-900 tracking-tight">Responsive Care – You Said, We Did, The Difference</h1>
          <p className="text-sm text-slate-500 mt-1">Track how care changed in response to client needs, feedback, or changing circumstances.</p>
        </div>
        <Button onClick={() => setIsRecordCreateOpen(true)} className="w-full shrink-0 bg-primary text-primary-foreground shadow-sm hover:bg-primary/90 sm:w-auto">
          <Plus className="w-4 h-4 mr-2" /> Record Response
        </Button>
      </div>

      {(isKloesError || isEvidenceError) && (
        <Card className="border-amber-200 bg-amber-50">
          <CardContent className="p-4 text-sm text-amber-900">
            Some linked CQC or Evidence Library options could not be loaded. Existing records remain available, but adding new links is temporarily limited.
          </CardContent>
        </Card>
      )}

      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4">
        <Card className="shadow-sm border-slate-200">
          <CardContent className="p-4">
            <p className="text-xs font-medium text-slate-500 uppercase tracking-wider mb-1">New This Month</p>
            <p className="text-2xl font-bold text-slate-900">{stats.totalThisMonth}</p>
          </CardContent>
        </Card>
        <Card className="shadow-sm border-slate-200">
          <CardContent className="p-4">
            <p className="text-xs font-medium text-slate-500 uppercase tracking-wider mb-1">Completed / Monitor</p>
            <p className="text-2xl font-bold text-emerald-600">
              {stats.completed} <span className="text-slate-400 font-normal text-lg">/ {stats.monitoring}</span>
            </p>
          </CardContent>
        </Card>
        <Card className="shadow-sm border-slate-200">
          <CardContent className="p-4">
            <p className="text-xs font-medium text-slate-500 uppercase tracking-wider mb-1">Client/Family Led</p>
            <p className="text-2xl font-bold text-slate-900 flex items-center gap-2">
              {stats.clientFamilyFeedback} <Users className="w-4 h-4 text-blue-500" />
            </p>
          </CardContent>
        </Card>
        <Card className="shadow-sm border-slate-200">
          <CardContent className="p-4">
            <p className="text-xs font-medium text-slate-500 uppercase tracking-wider mb-1">Deterioration/Risk</p>
            <p className="text-2xl font-bold text-amber-600 flex items-center gap-2">
              {stats.deteriorationRisk} <AlertCircle className="w-4 h-4" />
            </p>
          </CardContent>
        </Card>
        <Card className="shadow-sm border-slate-200">
          <CardContent className="p-4">
            <p className="text-xs font-medium text-slate-500 uppercase tracking-wider mb-1">Continuity Kept</p>
            <p className="text-2xl font-bold text-slate-900 flex items-center gap-2">
              {stats.continuityMaintained} <ListChecks className="w-4 h-4 text-emerald-500" />
            </p>
          </CardContent>
        </Card>
        <Card className="shadow-sm border-slate-200">
          <CardContent className="p-4">
            <p className="text-xs font-medium text-slate-500 uppercase tracking-wider mb-1">Safety/Wellbeing Up</p>
            <p className="text-2xl font-bold text-slate-900 flex items-center gap-2">
              {stats.improvedSafetyEtc} <TrendingUp className="w-4 h-4 text-purple-500" />
            </p>
          </CardContent>
        </Card>
      </div>

      <div className="flex min-w-0 flex-col items-stretch gap-6 md:h-[calc(100vh-18rem)] md:min-h-[600px] md:flex-row md:items-start">
        {/* Left Pane: List */}
        <div className="flex max-h-[520px] min-w-0 w-full flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm md:h-full md:max-h-none md:w-[35%]">
          <div className="p-4 border-b border-slate-100 space-y-3 bg-slate-50/50">
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
              <Input 
                placeholder="Search responsive care records..." 
                className="pl-9 bg-white border-slate-200 shadow-sm" 
                value={search} 
                onChange={e => setSearch(e.target.value)} 
              />
            </div>
            <div className="flex flex-col sm:flex-row gap-2">
              <Select value={statusFilter} onValueChange={setStatusFilter}>
                <SelectTrigger className="bg-white text-xs h-8"><SelectValue placeholder="Status" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Statuses</SelectItem>
                  {STATUS_OPTIONS.map(s => <SelectItem key={s} value={s}>{s}</SelectItem>)}
                </SelectContent>
              </Select>
              <Select value={raisedByFilter} onValueChange={setRaisedByFilter}>
                <SelectTrigger className="bg-white text-xs h-8"><SelectValue placeholder="Raised By" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Sources</SelectItem>
                  {RAISED_BY_OPTIONS.map(s => <SelectItem key={s} value={s}>{s}</SelectItem>)}
                </SelectContent>
              </Select>
              <Select value={triggerTypeFilter} onValueChange={setTriggerTypeFilter}>
                <SelectTrigger className="bg-white text-xs h-8"><SelectValue placeholder="Trigger Type" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Triggers</SelectItem>
                  {TRIGGER_TYPE_OPTIONS.map(s => <SelectItem key={s} value={s}>{s}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="flex justify-end">
              <Button
                type="button"
                variant={showArchived ? "secondary" : "outline"}
                size="sm"
                className="h-7 text-xs"
                onClick={() => setShowArchived((v) => !v)}
              >
                {showArchived ? "Showing archived / misfiled" : "Show archived / misfiled"}
              </Button>
            </div>
          </div>
          
          <div className="flex-1 overflow-y-auto">
            {filteredRecords.length === 0 ? (
              <div className="p-8 text-center text-slate-500 text-sm">
                No records found.
              </div>
            ) : (
              filteredRecords.map(r => (
                <div 
                  key={r.id} 
                  onClick={() => setSelectedId(r.id)}
                  className={`p-4 border-b border-slate-100 cursor-pointer transition-colors ${selectedId === r.id ? 'bg-primary/5 border-l-2 border-l-primary' : 'hover:bg-slate-50 border-l-2 border-l-transparent'}`}
                >
                  <div className="flex justify-between items-start mb-1.5 gap-2">
                    <span className={`font-medium text-sm line-clamp-1 ${selectedId === r.id ? 'text-primary font-semibold' : 'text-slate-900'}`}>
                      {r.clientName}
                    </span>
                    <div className="flex items-center gap-1 shrink-0">
                      {r.archived && <Badge variant="secondary" className="bg-slate-200 text-slate-800 text-[10px] px-1.5 py-0">Archived</Badge>}
                      <StatusBadge status={r.status} />
                    </div>
                  </div>
                  <div className="flex items-center text-xs text-slate-500 mt-1 space-x-2">
                    <span className="truncate max-w-[120px] font-medium text-slate-600 bg-slate-100 px-1.5 py-0.5 rounded" title={r.triggerType}>{r.triggerType}</span>
                    <span>•</span>
                    <span>{r.identifiedDate ? format(parseISO(r.identifiedDate), "MMM yyyy") : "Date not recorded"}</span>
                  </div>
                  <div className="mt-2 text-xs text-slate-600 line-clamp-2">
                    {r.requestIdentified}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Right Pane: Detail */}
        <div className="relative flex min-w-0 w-full flex-col overflow-x-hidden rounded-xl border border-slate-200 bg-white shadow-sm md:h-full md:w-[65%]">
          {selectedRecord ? (
            <div className="min-w-0 flex-1 space-y-6 overflow-x-hidden p-4 md:overflow-y-auto md:p-6">
              <div className="flex min-w-0 flex-col items-stretch justify-between gap-4 sm:flex-row sm:items-start">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2 mb-3">
                    <StatusBadge status={selectedRecord.status} />
                    <Badge variant="outline" className="shadow-none text-slate-600 bg-slate-50 border-slate-200">
                      Raised by: {selectedRecord.raisedBy}
                    </Badge>
                    <Badge variant="outline" className="shadow-none text-amber-700 bg-amber-50 border-amber-200">
                      Trigger: {selectedRecord.triggerType}
                    </Badge>
                    <Badge variant="outline" className="shadow-none text-emerald-700 bg-emerald-50 border-emerald-200">
                      Outcome: {selectedRecord.outcomeDirection}
                    </Badge>
                    {selectedRecord.kloeCode && (
                      <Badge variant="outline" className="shadow-none text-indigo-700 bg-indigo-50 border-indigo-200">
                        {selectedRecord.kloeCode}
                      </Badge>
                    )}
                    {selectedRecord.misfiledHr && (
                      <Badge variant="outline" className="shadow-none text-rose-800 bg-rose-50 border-rose-200">
                        Misfiled — belongs in staff supervision/HR
                      </Badge>
                    )}
                  </div>
                  {selectedRecord.misfiledHr && (
                    <div className="mb-3 rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-900 flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="font-semibold">Misfiled — belongs in staff supervision/HR</p>
                        <p className="text-rose-800 mt-0.5">
                          Hidden from active Responsive Care evidence and excluded from whole-service AI review.
                          {selectedRecord.misfiledNote ? ` Note: ${selectedRecord.misfiledNote}` : ""}
                        </p>
                      </div>
                      <Button variant="outline" size="sm" disabled={flaggingBusy} onClick={() => void setMisfiledFlag(selectedRecord.id, false)}>
                        Unflag
                      </Button>
                    </div>
                  )}
                  <h2 className="break-words text-2xl font-bold leading-tight text-slate-900">{selectedRecord.clientName}</h2>
                  <p className="mt-1 flex flex-wrap items-center gap-1 text-sm text-slate-500">
                    <CalendarClock className="w-4 h-4" />
                    Identified: {selectedRecord.identifiedDate ? format(parseISO(selectedRecord.identifiedDate), "d MMMM yyyy") : "Date not recorded"}
                    {selectedRecord.implementedDate && ` • Implemented: ${format(parseISO(selectedRecord.implementedDate), "d MMMM yyyy")}`}
                  </p>
                </div>
                <div className="grid w-full shrink-0 grid-cols-2 gap-2 sm:flex sm:w-auto sm:items-center">
                  <Button variant="outline" size="sm" onClick={() => handleCopySummary(selectedRecord)} className="shadow-sm w-full sm:w-auto">
                    {copiedId === selectedRecord.id ? <Check className="w-4 h-4 mr-2 text-emerald-500" /> : <Copy className="w-4 h-4 mr-2" />}
                    CQC Summary
                  </Button>
                  <Button variant="outline" size="sm" onClick={() => { setRecordToEdit(selectedRecord); setIsRecordCreateOpen(true); }} className="shadow-sm w-full sm:w-auto">
                    <Edit2 className="w-4 h-4 mr-2" /> Edit
                  </Button>
                  {!selectedRecord.misfiledHr && (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={flaggingBusy}
                      onClick={() => void setMisfiledFlag(selectedRecord.id, true)}
                      className="shadow-sm w-full sm:w-auto text-rose-700 border-rose-200 hover:bg-rose-50"
                    >
                      Flag misfiled (HR)
                    </Button>
                  )}
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label="Delete record"
                    className="text-destructive hover:bg-destructive/10 w-full sm:w-auto justify-start"
                    onClick={() => setRecordToDelete(selectedRecord)}
                  >
                    <Trash2 className="w-4 h-4" />
                  </Button>
                </div>
              </div>

              {/* Four Pillar CQC Evidence Chain */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {/* What was identified */}
                <div className="bg-slate-50 border border-slate-100 rounded-xl p-4 shadow-sm flex flex-col h-full">
                  <h3 className="text-sm font-bold text-slate-900 mb-2 flex items-center gap-2 uppercase tracking-wider">
                    <Search className="w-4 h-4 text-slate-500" /> What Was Identified
                  </h3>
                  <p className="text-sm text-slate-700 whitespace-pre-wrap flex-1">{selectedRecord.requestIdentified}</p>
                </div>

                {/* What we did */}
                <div className="bg-blue-50/50 border border-blue-100 rounded-xl p-4 shadow-sm flex flex-col h-full">
                  <h3 className="text-sm font-bold text-blue-900 mb-2 flex items-center gap-2 uppercase tracking-wider">
                    <ShieldCheck className="w-4 h-4 text-blue-500" /> What We Did
                  </h3>
                  <p className="text-sm text-blue-800 whitespace-pre-wrap flex-1">{selectedRecord.actionTaken}</p>
                </div>

                {/* How quickly we acted */}
                <div className="bg-amber-50/50 border border-amber-100 rounded-xl p-4 shadow-sm flex flex-col h-full">
                  <h3 className="text-sm font-bold text-amber-900 mb-2 flex items-center gap-2 uppercase tracking-wider">
                    <Clock className="w-4 h-4 text-amber-500" /> How Quickly We Acted
                  </h3>
                  <p className="text-sm text-amber-800 whitespace-pre-wrap flex-1 font-medium">
                    {selectedRecord.responseSpeed || "Not recorded"}
                  </p>
                </div>

                {/* What difference it made */}
                <div className="bg-emerald-50/50 border border-emerald-100 rounded-xl p-4 shadow-sm flex flex-col h-full">
                  <h3 className="text-sm font-bold text-emerald-900 mb-2 flex items-center gap-2 uppercase tracking-wider">
                    <TrendingUp className="w-4 h-4 text-emerald-500" /> What Difference It Made
                  </h3>
                  <p className="text-sm text-emerald-800 whitespace-pre-wrap flex-1 font-medium">
                    {selectedRecord.differenceMade}
                  </p>
                </div>
              </div>

              <div className="space-y-5 pt-4">
                {selectedRecord.impactAreas && selectedRecord.impactAreas.length > 0 && (
                  <div>
                    <h3 className="text-xs font-bold text-slate-500 uppercase tracking-wider mb-2">Impact Areas</h3>
                    <div className="flex flex-wrap gap-2">
                      {selectedRecord.impactAreas.map(area => (
                        <Badge key={area} variant="secondary" className="bg-purple-100 text-purple-800 hover:bg-purple-100 shadow-none border-transparent">
                          {area}
                        </Badge>
                      ))}
                    </div>
                  </div>
                )}
                
                {selectedRecord.decisionParticipants && (
                  <div>
                    <h3 className="text-xs font-bold text-slate-500 uppercase tracking-wider mb-1">Decision Participants</h3>
                    <div className="text-sm text-slate-900 bg-slate-50 p-3 rounded-lg border border-slate-100">
                      {selectedRecord.decisionParticipants}
                    </div>
                  </div>
                )}
              </div>

              {selectedRecord.evidenceIds && selectedRecord.evidenceIds.length > 0 && (
                <div className="pt-4 border-t border-slate-100">
                  <h3 className="text-sm font-bold text-slate-900 mb-3 flex items-center gap-2">
                    <FileText className="w-4 h-4 text-slate-400" /> Linked Evidence
                  </h3>
                  <div className="flex flex-wrap gap-2">
                    {selectedEvidence.map(e => (
                      <div key={e.id} className="flex items-center gap-2 bg-slate-50 border border-slate-200 rounded-md px-3 py-1.5 text-sm">
                        <FileText className="w-3.5 h-3.5 text-slate-400" />
                        <span className="font-medium text-slate-700">{e.title}</span>
                        <span className="text-slate-400 text-xs">({e.evidenceType})</span>
                      </div>
                    ))}
                  </div>
                  {!isEvidenceLoading && !isEvidenceError && missingEvidenceCount > 0 && (
                    <p className="mt-3 rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800">
                      {missingEvidenceCount} linked evidence item{missingEvidenceCount === 1 ? "" : "s"} could not be resolved. Update this record before using it as CQC evidence.
                    </p>
                  )}
                </div>
              )}
            </div>
          ) : (
            <div className="flex-1 flex flex-col items-center justify-center p-12 text-slate-400 text-center bg-slate-50/50">
              <div className="w-16 h-16 rounded-full bg-slate-100 flex items-center justify-center mb-4 border border-slate-200">
                <HeartHandshake className="w-8 h-8 text-slate-300" />
              </div>
              <h3 className="text-lg font-medium text-slate-600 mb-1">No record selected</h3>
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
            <DialogTitle>Delete Responsive Care Record</DialogTitle>
            <DialogDescription>
              Are you sure you want to delete this responsive care record? This will permanently remove it from the register.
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
  record: ResponsiveCareRecord | null,
  kloes: Kloe[],
  evidences: Evidence[],
  linkedDataLoading: boolean,
  linkedDataError: boolean,
}) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const isEdit = !!record;
  
  const [formData, setFormData] = useState<FormData>({
    clientName: "",
    identifiedDate: "",
    requestIdentified: "",
    raisedBy: "Client",
    triggerType: "Client request",
    actionTaken: "",
    implementedDate: "",
    decisionParticipants: "",
    responseSpeed: "",
    differenceMade: "",
    outcomeDirection: "Not yet known",
    impactAreas: [],
    status: "Open",
    evidenceIds: [],
    kloeId: "",
  });

  useEffect(() => {
    if (open) {
      if (record) {
        setFormData({
          clientName: record.clientName,
          identifiedDate: toDateInputValue(record.identifiedDate),
          requestIdentified: record.requestIdentified,
          raisedBy: record.raisedBy,
          triggerType: record.triggerType,
          actionTaken: record.actionTaken,
          implementedDate: toDateInputValue(record.implementedDate),
          decisionParticipants: record.decisionParticipants || "",
          responseSpeed: record.responseSpeed || "",
          differenceMade: record.differenceMade,
          outcomeDirection: record.outcomeDirection,
          impactAreas: [...record.impactAreas],
          status: record.status,
          evidenceIds: record.evidenceIds ? record.evidenceIds.map(String) : [],
          kloeId: record.kloeId ? String(record.kloeId) : "",
        });
      } else {
        setFormData({
          clientName: "",
          identifiedDate: format(new Date(), "yyyy-MM-dd"),
          requestIdentified: "",
          raisedBy: "Client",
          triggerType: "Client request",
          actionTaken: "",
          implementedDate: format(new Date(), "yyyy-MM-dd"),
          decisionParticipants: "",
          responseSpeed: "",
          differenceMade: "",
          outcomeDirection: "Not yet known",
          impactAreas: [],
          status: "Open",
          evidenceIds: [],
          kloeId: "",
        });
      }
    }
  }, [open, record]);

  const createMutation = useCreateResponsiveCareRecord({
    mutation: {
      onSuccess: () => {
        queryClient.invalidateQueries({ queryKey: getListResponsiveCareRecordsQueryKey() });
        toast({ title: "Record created successfully" });
        onOpenChange(false);
      },
      onError: (err: any) => {
        toast({
          title: "Failed to create record",
          description: err.message || "An error occurred",
          variant: "destructive",
        });
      }
    }
  });

  const updateMutation = useUpdateResponsiveCareRecord({
    mutation: {
      onSuccess: () => {
        queryClient.invalidateQueries({ queryKey: getListResponsiveCareRecordsQueryKey() });
        toast({ title: "Record updated successfully" });
        onOpenChange(false);
      },
      onError: (err: any) => {
        toast({
          title: "Failed to update record",
          description: err.message || "An error occurred",
          variant: "destructive",
        });
      }
    }
  });

  const isPending = createMutation.isPending || updateMutation.isPending;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.clientName.trim() || !formData.requestIdentified.trim() || !formData.actionTaken.trim() || !formData.differenceMade.trim()) {
      toast({
        title: "Missing required fields",
        description: "Please fill in all required text fields.",
        variant: "destructive",
      });
      return;
    }

    const payload: ResponsiveCareInput = {
      clientName: formData.clientName,
      identifiedDate: formData.identifiedDate || null,
      requestIdentified: formData.requestIdentified,
      raisedBy: formData.raisedBy,
      triggerType: formData.triggerType,
      actionTaken: formData.actionTaken,
      implementedDate: formData.implementedDate || null,
      decisionParticipants: formData.decisionParticipants || null,
      responseSpeed: formData.responseSpeed || null,
      differenceMade: formData.differenceMade,
      outcomeDirection: formData.outcomeDirection,
      impactAreas: formData.impactAreas,
      status: formData.status,
      evidenceIds: formData.evidenceIds.map(Number).filter(n => !isNaN(n)),
      kloeId: formData.kloeId ? Number(formData.kloeId) : null,
    };

    if (isEdit && record) {
      updateMutation.mutate({ id: record.id, data: payload });
    } else {
      createMutation.mutate({ data: payload });
    }
  };

  const toggleEvidence = (id: string) => {
    setFormData(prev => ({
      ...prev,
      evidenceIds: prev.evidenceIds.includes(id) 
        ? prev.evidenceIds.filter(e => e !== id)
        : [...prev.evidenceIds, id]
    }));
  };

  const toggleImpactArea = (area: ResponsiveCareInputImpactAreasItem) => {
    setFormData(prev => ({
      ...prev,
      impactAreas: prev.impactAreas.includes(area)
        ? prev.impactAreas.filter(a => a !== area)
        : [...prev.impactAreas, area]
    }));
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{isEdit ? "Edit Responsive Care Record" : "Add Responsive Care Record"}</DialogTitle>
          <DialogDescription>
            Document how care was adapted to meet changing needs.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-6 mt-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label>Client Name / Identifier <span className="text-red-500">*</span></Label>
              <Input 
                value={formData.clientName} 
                onChange={e => setFormData({...formData, clientName: e.target.value})} 
                placeholder="e.g. John S."
                required
              />
            </div>
            
            <div className="space-y-2">
              <Label>Status <span className="text-red-500">*</span></Label>
              <Select value={formData.status} onValueChange={(v: ResponsiveCareInputStatus) => setFormData({...formData, status: v})}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {STATUS_OPTIONS.map(s => <SelectItem key={s} value={s}>{s}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label>Identified Date</Label>
              <Input 
                type="date" 
                value={formData.identifiedDate || ""}
                onChange={e => setFormData({...formData, identifiedDate: e.target.value})} 
              />
              <p className="text-xs text-slate-500">Leave blank if date is not recorded.</p>
            </div>
            
            <div className="space-y-2">
              <Label>Implemented Date</Label>
              <Input 
                type="date" 
                value={formData.implementedDate || ""}
                onChange={e => setFormData({...formData, implementedDate: e.target.value})} 
              />
            </div>

            <div className="space-y-2">
              <Label>Raised By <span className="text-red-500">*</span></Label>
              <Select value={formData.raisedBy} onValueChange={(v: ResponsiveCareInputRaisedBy) => setFormData({...formData, raisedBy: v})}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {RAISED_BY_OPTIONS.map(s => <SelectItem key={s} value={s}>{s}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label>Trigger Type <span className="text-red-500">*</span></Label>
              <Select value={formData.triggerType} onValueChange={(v: ResponsiveCareInputTriggerType) => setFormData({...formData, triggerType: v})}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {TRIGGER_TYPE_OPTIONS.map(s => <SelectItem key={s} value={s}>{s}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label>Outcome Direction <span className="text-red-500">*</span></Label>
              <Select
                value={formData.outcomeDirection}
                onValueChange={(v: ResponsiveCareInputOutcomeDirection) => setFormData({ ...formData, outcomeDirection: v })}
              >
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {OUTCOME_DIRECTION_OPTIONS.map((option) => (
                    <SelectItem key={option} value={option}>{option}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="space-y-4 pt-2 border-t border-slate-100">
            <h3 className="text-sm font-bold text-slate-700">The CQC Evidence Chain</h3>
            
            <div className="space-y-2">
              <Label>What Was Identified? <span className="text-red-500">*</span></Label>
              <Textarea 
                value={formData.requestIdentified} 
                onChange={e => setFormData({...formData, requestIdentified: e.target.value})} 
                placeholder="Describe the need, request, feedback, or deterioration..."
                className="min-h-[80px]"
                required
              />
              <NarrativeAssist label="What Was Identified?" value={formData.requestIdentified} onApply={text => setFormData(f => ({ ...f, requestIdentified: text }))} />
            </div>

            <div className="space-y-2">
              <Label>What We Did (Action Taken) <span className="text-red-500">*</span></Label>
              <Textarea 
                value={formData.actionTaken} 
                onChange={e => setFormData({...formData, actionTaken: e.target.value})} 
                placeholder="What steps were taken to respond? How was the care plan adapted?"
                className="min-h-[80px]"
                required
              />
              <NarrativeAssist label="What We Did (Action Taken)" value={formData.actionTaken} onApply={text => setFormData(f => ({ ...f, actionTaken: text }))} />
            </div>

            <div className="space-y-2">
              <Label>How Quickly We Acted (Response Speed)</Label>
              <Input 
                value={formData.responseSpeed || ""}
                onChange={e => setFormData({...formData, responseSpeed: e.target.value})} 
                placeholder="e.g. Immediate, Same day, Within 48 hours"
              />
            </div>

            <div className="space-y-2">
              <Label>What Difference It Made (Impact) <span className="text-red-500">*</span></Label>
              <Textarea 
                value={formData.differenceMade} 
                onChange={e => setFormData({...formData, differenceMade: e.target.value})} 
                placeholder="Describe the outcome for the client..."
                className="min-h-[80px]"
                required
              />
              <NarrativeAssist label="What Difference It Made (Impact)" value={formData.differenceMade} onApply={text => setFormData(f => ({ ...f, differenceMade: text }))} />
            </div>
          </div>

          <div className="space-y-2 pt-2 border-t border-slate-100">
            <Label>Decision Participants</Label>
            <Input 
              value={formData.decisionParticipants || ""}
              onChange={e => setFormData({...formData, decisionParticipants: e.target.value})} 
              placeholder="e.g. Client, Family, GP, Care Manager"
            />
          </div>

          <div className="space-y-2 pt-2 border-t border-slate-100">
            <Label>Impact Areas</Label>
            <div className="flex flex-wrap gap-4 pt-1">
              {IMPACT_AREAS_OPTIONS.map((area) => (
                <div key={area} className="flex items-center space-x-2">
                  <Checkbox 
                    id={`impact-${area}`} 
                    checked={formData.impactAreas.includes(area)}
                    onCheckedChange={() => toggleImpactArea(area)}
                  />
                  <label 
                    htmlFor={`impact-${area}`} 
                    className="text-sm font-medium leading-none peer-disabled:cursor-not-allowed peer-disabled:opacity-70"
                  >
                    {area}
                  </label>
                </div>
              ))}
            </div>
          </div>

          <div className="space-y-4 pt-4 border-t border-slate-100">
            <div className="space-y-2">
              <Label>Link CQC Statement (KLOE)</Label>
              <Select value={formData.kloeId} onValueChange={v => setFormData({...formData, kloeId: v === "none" ? "" : v})}>
                <SelectTrigger>
                  <SelectValue placeholder={linkedDataLoading ? "Loading statements..." : linkedDataError ? "Error loading statements" : "Select a CQC statement..."} />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">None</SelectItem>
                  {kloes.map(k => (
                    <SelectItem key={k.id} value={String(k.id)}>{k.code} - {k.question}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label>Link Evidence Items</Label>
              <div className="max-h-[150px] overflow-y-auto border border-slate-200 rounded-md p-2 space-y-1 bg-slate-50">
                {linkedDataLoading ? (
                  <p className="text-sm text-slate-500 p-2">Loading evidence...</p>
                ) : linkedDataError ? (
                  <p className="text-sm text-red-500 p-2">Could not load evidence library.</p>
                ) : evidences.length === 0 ? (
                  <p className="text-sm text-slate-500 p-2">No evidence available.</p>
                ) : (
                  evidences.map(e => (
                    <label key={e.id} className="flex items-center gap-2 p-2 hover:bg-slate-100 rounded cursor-pointer">
                      <Checkbox 
                        checked={formData.evidenceIds.includes(String(e.id))} 
                        onCheckedChange={() => toggleEvidence(String(e.id))} 
                      />
                      <div className="flex flex-col">
                        <span className="text-sm font-medium leading-none">{e.title}</span>
                        <span className="text-xs text-slate-500">{e.evidenceType}</span>
                      </div>
                    </label>
                  ))
                )}
              </div>
            </div>
          </div>

          <DialogFooter className="pt-4 border-t border-slate-100">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={isPending}>
              Cancel
            </Button>
            <Button type="submit" disabled={isPending}>
              {isPending ? "Saving..." : isEdit ? "Update Record" : "Create Record"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
