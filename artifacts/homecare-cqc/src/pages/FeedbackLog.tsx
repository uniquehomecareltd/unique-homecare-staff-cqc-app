import React, { useState, useMemo, useEffect } from "react";
import { format, isBefore, startOfDay, parseISO } from "date-fns";
import { 
  Search, Plus, MessageSquare, AlertCircle, 
  Clock, Trash2, Edit2, CheckCircle2, ChevronRight, AlertTriangle 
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
  useListFeedbackRecords,
  getListFeedbackRecordsQueryKey,
  useCreateFeedbackRecord,
  useUpdateFeedbackRecord,
  useDeleteFeedbackRecord,
  useCreateFeedbackAction,
  useUpdateFeedbackAction,
  useDeleteFeedbackAction,
  FeedbackRecord,
  FeedbackAction,
  FeedbackRecordInput,
  FeedbackActionInput
} from "@workspace/api-client-react";

// --- Shared Utilities ---

const COMPLAINT_STATUSES = ["Open", "Investigating", "Resolved", "Closed"];
const COMPLIMENT_STATUSES = ["Received", "Shared", "Closed"];
const PRIORITIES = ["Low", "Medium", "High"];
const ACTION_STATUSES = ["Not Started", "In Progress", "Completed"];

function PriorityBadge({ priority }: { priority: string }) {
  if (priority === 'High') return <Badge variant="destructive" className="shadow-none">High</Badge>;
  if (priority === 'Medium') return <Badge variant="default" className="bg-amber-500 hover:bg-amber-600 text-white shadow-none border-transparent">Medium</Badge>;
  return <Badge variant="outline" className="shadow-none text-slate-600">Low</Badge>;
}

function StatusBadge({ status, type }: { status: string, type?: string }) {
  if (['Resolved', 'Closed', 'Shared'].includes(status)) {
    return <Badge variant="default" className="bg-emerald-500 hover:bg-emerald-600 text-white shadow-none border-transparent">{status}</Badge>;
  }
  if (type === 'complaint') {
    return <Badge variant="secondary" className="shadow-none">{status}</Badge>;
  }
  return <Badge variant="secondary" className="shadow-none bg-blue-100 text-blue-800 hover:bg-blue-100">{status}</Badge>;
}

// --- Main Page Component ---

export default function FeedbackLog() {
  const { data: records = [], isLoading } = useListFeedbackRecords();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  
  // States
  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState<string>("all");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [selectedId, setSelectedId] = useState<number | null>(null);

  const [isRecordCreateOpen, setIsRecordCreateOpen] = useState(false);
  const [recordToEdit, setRecordToEdit] = useState<FeedbackRecord | null>(null);

  const [isActionCreateOpen, setIsActionCreateOpen] = useState(false);
  const [actionToEdit, setActionToEdit] = useState<FeedbackAction | null>(null);

  const [recordToDelete, setRecordToDelete] = useState<FeedbackRecord | null>(null);
  const [actionToDelete, setActionToDelete] = useState<FeedbackAction | null>(null);

  // Derived Data
  const filteredRecords = useMemo(() => {
    return records.filter(r => {
      if (typeFilter !== "all" && r.type !== typeFilter) return false;
      if (statusFilter !== "all" && r.status !== statusFilter) return false;
      if (search) {
        const query = search.toLowerCase();
        return (
          r.title.toLowerCase().includes(query) ||
          (r.sourceName && r.sourceName.toLowerCase().includes(query)) ||
          (r.category && r.category.toLowerCase().includes(query)) ||
          r.details.toLowerCase().includes(query)
        );
      }
      return true;
    });
  }, [records, search, typeFilter, statusFilter]);

  const selectedRecord = useMemo(() => records.find(r => r.id === selectedId) || null, [records, selectedId]);

  const stats = useMemo(() => {
    let total = 0;
    let openComplaints = 0;
    let openCompliments = 0;
    let overdueActions = 0;

    const today = startOfDay(new Date());

    records.forEach(r => {
      total++;
      if (r.type === 'complaint' && !['Resolved', 'Closed'].includes(r.status)) {
        openComplaints++;
      }
      if (r.type === 'compliment' && r.status === 'Received') {
        openCompliments++;
      }
      r.actions?.forEach(a => {
        if (a.status !== 'Completed' && a.dueDate) {
          if (isBefore(parseISO(a.dueDate), today)) {
            overdueActions++;
          }
        }
      });
    });

    return { total, openComplaints, openCompliments, overdueActions };
  }, [records]);

  // Mutations for Deletes
  const deleteRecordMutation = useDeleteFeedbackRecord({
    mutation: {
      onSuccess: () => {
        queryClient.invalidateQueries({ queryKey: getListFeedbackRecordsQueryKey() });
        toast({ title: "Record deleted" });
        if (recordToDelete?.id === selectedId) setSelectedId(null);
        setRecordToDelete(null);
      }
    }
  });

  const deleteActionMutation = useDeleteFeedbackAction({
    mutation: {
      onSuccess: () => {
        queryClient.invalidateQueries({ queryKey: getListFeedbackRecordsQueryKey() });
        toast({ title: "Action deleted" });
        setActionToDelete(null);
      }
    }
  });

  if (isLoading) {
    return (
      <div className="flex items-center justify-center h-full">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary" />
      </div>
    );
  }

  return (
    <div className="p-6 max-w-[1600px] mx-auto space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 tracking-tight">Feedback Log</h1>
          <p className="text-sm text-slate-500 mt-1">Manage and track all complaints and compliments.</p>
        </div>
        <Button onClick={() => setIsRecordCreateOpen(true)} className="shadow-sm">
          <Plus className="w-4 h-4 mr-2" /> Add Feedback
        </Button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        <Card className="shadow-sm border-slate-200">
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-sm font-medium text-slate-500">Total Records</p>
              <p className="text-2xl font-bold text-slate-900">{stats.total}</p>
            </div>
            <div className="w-10 h-10 rounded-full bg-slate-100 flex items-center justify-center text-slate-500">
              <MessageSquare className="w-5 h-5" />
            </div>
          </CardContent>
        </Card>
        <Card className="shadow-sm border-slate-200">
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-sm font-medium text-slate-500">Open Complaints</p>
              <p className="text-2xl font-bold text-slate-900">{stats.openComplaints}</p>
            </div>
            <div className="w-10 h-10 rounded-full bg-red-50 flex items-center justify-center text-red-500">
              <AlertTriangle className="w-5 h-5" />
            </div>
          </CardContent>
        </Card>
        <Card className="shadow-sm border-slate-200">
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-sm font-medium text-slate-500">Unshared Compliments</p>
              <p className="text-2xl font-bold text-slate-900">{stats.openCompliments}</p>
            </div>
            <div className="w-10 h-10 rounded-full bg-emerald-50 flex items-center justify-center text-emerald-500">
              <CheckCircle2 className="w-5 h-5" />
            </div>
          </CardContent>
        </Card>
        <Card className="shadow-sm border-slate-200">
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-sm font-medium text-slate-500">Overdue Actions</p>
              <p className="text-2xl font-bold text-slate-900">{stats.overdueActions}</p>
            </div>
            <div className="w-10 h-10 rounded-full bg-amber-50 flex items-center justify-center text-amber-500">
              <Clock className="w-5 h-5" />
            </div>
          </CardContent>
        </Card>
      </div>

      <div className="flex flex-col md:flex-row gap-6 items-start h-[calc(100vh-16rem)] min-h-[600px]">
        {/* Left Pane: List */}
        <div className="w-full md:w-[35%] flex flex-col bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden h-full">
          <div className="p-4 border-b border-slate-100 space-y-3 bg-slate-50/50">
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
              <Input 
                placeholder="Search feedback..." 
                className="pl-9 bg-white border-slate-200 shadow-sm" 
                value={search} 
                onChange={e => setSearch(e.target.value)} 
              />
            </div>
            <div className="flex gap-2">
              <Select value={typeFilter} onValueChange={setTypeFilter}>
                <SelectTrigger className="bg-white" data-testid="feedback-type-filter"><SelectValue placeholder="All Types" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Types</SelectItem>
                  <SelectItem value="complaint">Complaints</SelectItem>
                  <SelectItem value="compliment">Compliments</SelectItem>
                </SelectContent>
              </Select>
              <Select value={statusFilter} onValueChange={setStatusFilter}>
                <SelectTrigger className="bg-white" data-testid="feedback-status-filter"><SelectValue placeholder="All Statuses" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Statuses</SelectItem>
                  <SelectItem value="Open">Open</SelectItem>
                  <SelectItem value="Investigating">Investigating</SelectItem>
                  <SelectItem value="Resolved">Resolved</SelectItem>
                  <SelectItem value="Received">Received</SelectItem>
                  <SelectItem value="Shared">Shared</SelectItem>
                  <SelectItem value="Closed">Closed</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
          
          <div className="flex-1 overflow-y-auto">
            {filteredRecords.length === 0 ? (
              <div data-testid="feedback-empty-state" className="p-8 text-center text-slate-500 text-sm">
                No feedback records found.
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
                      {r.title}
                    </span>
                    <Badge variant={r.type === 'complaint' ? 'destructive' : 'secondary'} className={`text-[10px] tracking-wider uppercase shadow-none whitespace-nowrap ${r.type === 'compliment' && 'bg-blue-50 text-blue-700 hover:bg-blue-50'}`}>
                      {r.type}
                    </Badge>
                  </div>
                  <div className="flex justify-between items-center text-xs text-slate-500">
                    <span className="truncate pr-2">
                      {r.sourceName || "Anonymous"} • {format(parseISO(r.feedbackDate), "d MMM yyyy")}
                    </span>
                    <StatusBadge status={r.status} type={r.type} />
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Right Pane: Detail */}
        <div className="w-full md:w-[65%] flex flex-col bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden h-full">
          {selectedRecord ? (
            <div className="flex-1 overflow-y-auto p-6 space-y-6">
              <div className="flex justify-between items-start gap-4">
                <div>
                  <div className="flex items-center gap-2 mb-3">
                    <Badge variant={selectedRecord.type === 'complaint' ? 'destructive' : 'secondary'} className={`text-[10px] tracking-wider uppercase shadow-none ${selectedRecord.type === 'compliment' && 'bg-blue-50 text-blue-700 hover:bg-blue-50'}`}>
                      {selectedRecord.type}
                    </Badge>
                    <PriorityBadge priority={selectedRecord.priority} />
                    <StatusBadge status={selectedRecord.status} type={selectedRecord.type} />
                  </div>
                  <h2 className="text-2xl font-bold text-slate-900 leading-tight">{selectedRecord.title}</h2>
                  <p className="text-sm text-slate-500 mt-1">
                    Received {format(parseISO(selectedRecord.feedbackDate), "PPP")} from <span className="font-medium text-slate-700">{selectedRecord.sourceName || "Anonymous"}</span> 
                    {selectedRecord.sourceRelationship ? ` (${selectedRecord.sourceRelationship})` : ""}
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <Button variant="outline" size="sm" onClick={() => { setRecordToEdit(selectedRecord); setIsRecordCreateOpen(true); }} className="shadow-sm">
                    <Edit2 className="w-4 h-4 mr-2" /> Edit
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label="Delete feedback record"
                    className="text-destructive hover:bg-destructive/10"
                    onClick={() => setRecordToDelete(selectedRecord)}
                  >
                    <Trash2 className="w-4 h-4" />
                  </Button>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4 text-sm border-y border-slate-100 py-4 bg-slate-50/30 rounded-lg px-4">
                <div>
                  <span className="text-slate-500 block mb-1 text-xs uppercase tracking-wider font-semibold">Category</span>
                  <span className="font-medium text-slate-900">{selectedRecord.category || "Uncategorized"}</span>
                </div>
                <div>
                  <span className="text-slate-500 block mb-1 text-xs uppercase tracking-wider font-semibold">Outcome</span>
                  <span className="font-medium text-slate-900">{selectedRecord.outcome || "Pending"}</span>
                </div>
              </div>

              <div className="space-y-5">
                <div>
                  <h3 className="text-sm font-bold text-slate-900 mb-2 flex items-center gap-2">
                    <MessageSquare className="w-4 h-4 text-slate-400" /> Details
                  </h3>
                  <div className="text-sm text-slate-700 whitespace-pre-wrap bg-slate-50 p-4 rounded-lg border border-slate-100 leading-relaxed">
                    {selectedRecord.details}
                  </div>
                </div>
                {selectedRecord.responseNotes && (
                  <div>
                    <h3 className="text-sm font-bold text-slate-900 mb-2 flex items-center gap-2">
                      <CheckCircle2 className="w-4 h-4 text-slate-400" /> Response & Resolution
                    </h3>
                    <div className="text-sm text-slate-700 whitespace-pre-wrap bg-slate-50 p-4 rounded-lg border border-slate-100 leading-relaxed">
                      {selectedRecord.responseNotes}
                    </div>
                  </div>
                )}
              </div>

              <div className="pt-4 border-t border-slate-100">
                <div className="flex items-center justify-between mb-4">
                  <h3 className="text-sm font-bold text-slate-900">Follow-up Actions</h3>
                  <Button variant="outline" size="sm" className="shadow-sm" onClick={() => { setActionToEdit(null); setIsActionCreateOpen(true); }}>
                    <Plus className="w-4 h-4 mr-2" /> Add Action
                  </Button>
                </div>
                {selectedRecord.actions && selectedRecord.actions.length > 0 ? (
                  <div className="space-y-3">
                    {selectedRecord.actions.map(action => {
                      const isOverdue = action.status !== 'Completed' && action.dueDate && isBefore(parseISO(action.dueDate), startOfDay(new Date()));
                      return (
                        <div key={action.id} data-testid={`feedback-action-${action.id}`} className={`p-4 border rounded-lg shadow-sm flex items-start gap-4 ${action.status === 'Completed' ? 'bg-slate-50 border-slate-200' : 'bg-white border-slate-200'}`}>
                          <div className="mt-0.5">
                            {action.status === 'Completed' ? (
                              <CheckCircle2 className="w-5 h-5 text-emerald-500" />
                            ) : isOverdue ? (
                              <AlertCircle className="w-5 h-5 text-red-500" />
                            ) : (
                              <Clock className="w-5 h-5 text-blue-500" />
                            )}
                          </div>
                          <div className="flex-1">
                            <div className="flex items-start justify-between gap-4">
                              <div>
                                <h4 className={`text-sm font-semibold ${action.status === 'Completed' ? 'text-slate-500 line-through' : 'text-slate-900'}`}>{action.title}</h4>
                                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 mt-1 text-xs text-slate-500">
                                  {action.owner && <span>Owner: <span className="font-medium text-slate-700">{action.owner}</span></span>}
                                  {action.dueDate && (
                                    <span className={isOverdue ? "text-red-600 font-medium flex items-center gap-1" : ""}>
                                      Due: {format(parseISO(action.dueDate), "d MMM yyyy")}
                                      {isOverdue && <span className="uppercase text-[9px] bg-red-100 px-1.5 py-0.5 rounded text-red-700">Overdue</span>}
                                    </span>
                                  )}
                                </div>
                              </div>
                              <div className="flex items-center gap-2 shrink-0">
                                <Badge variant="outline" className="shadow-none bg-white">{action.status}</Badge>
                                {action.completedAt && (
                                  <span data-testid={`feedback-action-${action.id}-completed-at`} className="text-xs text-emerald-700 whitespace-nowrap">
                                    Completed {format(parseISO(action.completedAt), "d MMM yyyy, HH:mm")}
                                  </span>
                                )}
                                <Button variant="ghost" size="icon" className="h-8 w-8 text-slate-400 hover:text-slate-700" onClick={() => { setActionToEdit(action); setIsActionCreateOpen(true); }}>
                                  <Edit2 className="w-4 h-4" />
                                </Button>
                                <Button variant="ghost" size="icon" className="h-8 w-8 text-slate-400 hover:text-destructive hover:bg-destructive/10" onClick={() => setActionToDelete(action)}>
                                  <Trash2 className="w-4 h-4" />
                                </Button>
                              </div>
                            </div>
                            {action.completionNotes && (
                              <div className="mt-3 text-xs text-slate-600 bg-slate-100 p-2.5 rounded-md border border-slate-200">
                                <span className="font-semibold block mb-0.5">Completion Notes:</span>
                                {action.completionNotes}
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="text-center p-8 bg-slate-50 border border-slate-100 rounded-lg text-sm text-slate-500">
                    No follow-up actions recorded yet.
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className="flex-1 flex flex-col items-center justify-center p-12 text-slate-400 text-center bg-slate-50/50">
              <div className="w-16 h-16 rounded-full bg-slate-100 flex items-center justify-center mb-4 border border-slate-200">
                <MessageSquare className="w-8 h-8 text-slate-300" />
              </div>
              <h3 className="text-lg font-medium text-slate-600 mb-1">No record selected</h3>
              <p className="text-sm max-w-[250px]">Select a feedback record from the list to view its details and manage actions.</p>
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
      />

      {selectedRecord && (
        <ActionDialog 
          open={isActionCreateOpen || !!actionToEdit} 
          onOpenChange={(open) => {
            if (!open) {
              setIsActionCreateOpen(false);
              setActionToEdit(null);
            }
          }} 
          action={actionToEdit} 
          feedbackId={selectedRecord.id}
        />
      )}

      {/* Delete Record Confirm */}
      <Dialog open={!!recordToDelete} onOpenChange={(o) => !o && setRecordToDelete(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete Record</DialogTitle>
            <DialogDescription>
              Are you sure you want to delete this feedback record? This action cannot be undone and will remove all associated follow-up actions.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRecordToDelete(null)} disabled={deleteRecordMutation.isPending}>Cancel</Button>
            <Button variant="destructive" onClick={() => recordToDelete && deleteRecordMutation.mutate({ id: recordToDelete.id })} disabled={deleteRecordMutation.isPending}>
              {deleteRecordMutation.isPending ? "Deleting..." : "Delete Record"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete Action Confirm */}
      <Dialog open={!!actionToDelete} onOpenChange={(o) => !o && setActionToDelete(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete Action</DialogTitle>
            <DialogDescription>
              Are you sure you want to delete this follow-up action?
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setActionToDelete(null)} disabled={deleteActionMutation.isPending}>Cancel</Button>
            <Button variant="destructive" onClick={() => actionToDelete && selectedRecord && deleteActionMutation.mutate({ id: selectedRecord.id, actionId: actionToDelete.id })} disabled={deleteActionMutation.isPending}>
              {deleteActionMutation.isPending ? "Deleting..." : "Delete Action"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

// --- Dialog Components ---

function RecordDialog({ open, onOpenChange, record }: { open: boolean, onOpenChange: (o: boolean) => void, record: FeedbackRecord | null }) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const isEdit = !!record;
  
  const [formData, setFormData] = useState<Partial<FeedbackRecordInput>>({
    type: "complaint" as any,
    priority: "Medium" as any,
    status: "Open" as any,
    feedbackDate: format(new Date(), "yyyy-MM-dd"),
    title: "",
    details: "",
    sourceName: "",
    sourceRelationship: "",
    category: "",
    responseNotes: "",
    outcome: ""
  });

  useEffect(() => {
    if (open) {
      if (record) {
        setFormData({
          type: record.type as any,
          priority: record.priority as any,
          status: record.status as any,
          feedbackDate: record.feedbackDate,
          title: record.title,
          details: record.details,
          sourceName: record.sourceName || "",
          sourceRelationship: record.sourceRelationship || "",
          category: record.category || "",
          responseNotes: record.responseNotes || "",
          outcome: record.outcome || ""
        });
      } else {
        setFormData({
          type: "complaint" as any,
          priority: "Medium" as any,
          status: "Open" as any,
          feedbackDate: format(new Date(), "yyyy-MM-dd"),
          title: "",
          details: "",
          sourceName: "",
          sourceRelationship: "",
          category: "",
          responseNotes: "",
          outcome: ""
        });
      }
    }
  }, [open, record]);

  // When type changes, ensure status is valid for the new type
  useEffect(() => {
    if (formData.type === 'complaint' && !COMPLAINT_STATUSES.includes(formData.status as string)) {
      setFormData(prev => ({ ...prev, status: "Open" as any }));
    } else if (formData.type === 'compliment' && !COMPLIMENT_STATUSES.includes(formData.status as string)) {
      setFormData(prev => ({ ...prev, status: "Received" as any }));
    }
  }, [formData.type, formData.status]);

  const createMutation = useCreateFeedbackRecord({
    mutation: {
      onSuccess: () => {
        queryClient.invalidateQueries({ queryKey: getListFeedbackRecordsQueryKey() });
        toast({ title: "Feedback record created" });
        onOpenChange(false);
      }
    }
  });

  const updateMutation = useUpdateFeedbackRecord({
    mutation: {
      onSuccess: () => {
        queryClient.invalidateQueries({ queryKey: getListFeedbackRecordsQueryKey() });
        toast({ title: "Feedback record updated" });
        onOpenChange(false);
      }
    }
  });

  const isSubmitting = createMutation.isPending || updateMutation.isPending;
  const isValid = formData.title?.trim() && formData.details?.trim() && formData.feedbackDate;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!isValid) return;

    const payload = {
      ...formData,
      sourceName: formData.sourceName?.trim() || null,
      sourceRelationship: formData.sourceRelationship?.trim() || null,
      category: formData.category?.trim() || null,
      responseNotes: formData.responseNotes?.trim() || null,
      outcome: formData.outcome?.trim() || null
    } as FeedbackRecordInput;

    if (isEdit && record) {
      updateMutation.mutate({ id: record.id, data: payload });
    } else {
      createMutation.mutate({ data: payload });
    }
  };

  const availableStatuses = formData.type === 'complaint' ? COMPLAINT_STATUSES : COMPLIMENT_STATUSES;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{isEdit ? "Edit Feedback Record" : "Add Feedback Record"}</DialogTitle>
          <DialogDescription>
            Record a new complaint or compliment to track follow-up and resolution.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-6 mt-4">
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label>Type</Label>
              <Select value={formData.type as string} onValueChange={v => setFormData({ ...formData, type: v as any })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="complaint">Complaint</SelectItem>
                  <SelectItem value="compliment">Compliment</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label>Date Received *</Label>
              <Input type="date" required value={formData.feedbackDate} onChange={e => setFormData({ ...formData, feedbackDate: e.target.value })} />
            </div>
          </div>

          <div className="space-y-2">
            <Label>Title / Summary *</Label>
            <Input required placeholder="Brief summary of the feedback" value={formData.title} onChange={e => setFormData({ ...formData, title: e.target.value })} />
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label>Source Name</Label>
              <Input placeholder="e.g. John Doe (Optional)" value={formData.sourceName || ""} onChange={e => setFormData({ ...formData, sourceName: e.target.value })} />
            </div>
            <div className="space-y-2">
              <Label>Relationship</Label>
              <Input placeholder="e.g. Family Member, Self" value={formData.sourceRelationship || ""} onChange={e => setFormData({ ...formData, sourceRelationship: e.target.value })} />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-4">
            <div className="space-y-2">
              <Label>Category</Label>
              <Input placeholder="e.g. Care Quality" value={formData.category || ""} onChange={e => setFormData({ ...formData, category: e.target.value })} />
            </div>
            <div className="space-y-2">
              <Label>Priority</Label>
              <Select value={formData.priority as string} onValueChange={v => setFormData({ ...formData, priority: v as any })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {PRIORITIES.map(p => <SelectItem key={p} value={p}>{p}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label>Status</Label>
              <Select value={formData.status as string} onValueChange={v => setFormData({ ...formData, status: v as any })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {availableStatuses.map(s => <SelectItem key={s} value={s}>{s}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="space-y-2">
            <Label>Details *</Label>
            <Textarea required placeholder="Full details of the feedback..." className="min-h-[120px]" value={formData.details} onChange={e => setFormData({ ...formData, details: e.target.value })} />
            <NarrativeAssist label="Feedback details" value={formData.details || ""} onApply={text => setFormData(f => ({ ...f, details: text }))} />
          </div>

          <div className="space-y-2">
            <Label>{formData.type === 'complaint' ? 'Response & Resolution Notes' : 'How was this shared?'}</Label>
            <Textarea placeholder="Notes on how this was handled..." className="min-h-[80px]" value={formData.responseNotes || ""} onChange={e => setFormData({ ...formData, responseNotes: e.target.value })} />
            <NarrativeAssist label={formData.type === "complaint" ? "Response & Resolution Notes" : "How was this shared?"} value={formData.responseNotes || ""} onApply={text => setFormData(f => ({ ...f, responseNotes: text }))} />
          </div>

          <div className="space-y-2">
            <Label>Outcome</Label>
            <Input placeholder="e.g. Apology issued, Process updated" value={formData.outcome || ""} onChange={e => setFormData({ ...formData, outcome: e.target.value })} />
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={isSubmitting}>Cancel</Button>
            <Button type="submit" disabled={!isValid || isSubmitting}>{isSubmitting ? "Saving..." : "Save Record"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function ActionDialog({ open, onOpenChange, action, feedbackId }: { open: boolean, onOpenChange: (o: boolean) => void, action: FeedbackAction | null, feedbackId: number }) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const isEdit = !!action;
  
  const [formData, setFormData] = useState<Partial<FeedbackActionInput>>({
    title: "",
    owner: "",
    dueDate: "",
    status: "Not Started" as any,
    completionNotes: ""
  });

  useEffect(() => {
    if (open) {
      if (action) {
        setFormData({
          title: action.title,
          owner: action.owner || "",
          dueDate: action.dueDate || "",
          status: action.status as any,
          completionNotes: action.completionNotes || ""
        });
      } else {
        setFormData({
          title: "",
          owner: "",
          dueDate: "",
          status: "Not Started" as any,
          completionNotes: ""
        });
      }
    }
  }, [open, action]);

  const createMutation = useCreateFeedbackAction({
    mutation: {
      onSuccess: (createdAction) => {
        queryClient.setQueryData<FeedbackRecord[]>(
          getListFeedbackRecordsQueryKey(),
          (currentRecords) => currentRecords?.map((record) =>
            record.id === feedbackId
              ? { ...record, actions: [...(record.actions ?? []), createdAction] }
              : record,
          ),
        );
        queryClient.invalidateQueries({ queryKey: getListFeedbackRecordsQueryKey() });
        toast({ title: "Action added" });
        onOpenChange(false);
      }
    }
  });

  const updateMutation = useUpdateFeedbackAction({
    mutation: {
      onSuccess: (updatedAction) => {
        queryClient.setQueryData<FeedbackRecord[]>(
          getListFeedbackRecordsQueryKey(),
          (currentRecords) => currentRecords?.map((record) =>
            record.id === feedbackId
              ? {
                  ...record,
                  actions: (record.actions ?? []).map((currentAction) =>
                    currentAction.id === updatedAction.id ? updatedAction : currentAction,
                  ),
                }
              : record,
          ),
        );
        queryClient.invalidateQueries({ queryKey: getListFeedbackRecordsQueryKey() });
        toast({ title: "Action updated" });
        onOpenChange(false);
      }
    }
  });

  const isSubmitting = createMutation.isPending || updateMutation.isPending;
  const isValid = formData.title?.trim();

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!isValid) return;

    const payload = {
      ...formData,
      owner: formData.owner?.trim() || null,
      dueDate: formData.dueDate || null,
      completionNotes: formData.completionNotes?.trim() || null
    } as FeedbackActionInput;

    if (isEdit && action) {
      updateMutation.mutate({ id: feedbackId, actionId: action.id, data: payload });
    } else {
      createMutation.mutate({ id: feedbackId, data: payload });
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{isEdit ? "Edit Action" : "Add Follow-up Action"}</DialogTitle>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-4 mt-4">
          <div className="space-y-2">
            <Label>Action Title *</Label>
            <Input required placeholder="What needs to be done?" value={formData.title} onChange={e => setFormData({ ...formData, title: e.target.value })} />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label>Owner</Label>
              <Input placeholder="Who is responsible?" value={formData.owner || ""} onChange={e => setFormData({ ...formData, owner: e.target.value })} />
            </div>
            <div className="space-y-2">
              <Label>Due Date</Label>
              <Input type="date" value={formData.dueDate || ""} onChange={e => setFormData({ ...formData, dueDate: e.target.value })} />
            </div>
          </div>
          <div className="space-y-2">
            <Label>Status</Label>
            <Select value={formData.status as string} onValueChange={v => setFormData({ ...formData, status: v as any })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {ACTION_STATUSES.map(s => <SelectItem key={s} value={s}>{s}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label>Completion Notes</Label>
            <Textarea placeholder="Notes on how this was completed..." value={formData.completionNotes || ""} onChange={e => setFormData({ ...formData, completionNotes: e.target.value })} />
            <NarrativeAssist label="Completion Notes" value={formData.completionNotes || ""} onApply={text => setFormData(f => ({ ...f, completionNotes: text }))} disabled={isSubmitting} />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={isSubmitting}>Cancel</Button>
            <Button type="submit" disabled={!isValid || isSubmitting}>{isSubmitting ? "Saving..." : "Save Action"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}