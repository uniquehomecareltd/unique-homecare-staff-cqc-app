import { useState, useRef, useEffect } from "react";
import { useParams, Link, useLocation } from "wouter";
import { 
  useGetKloe, 
  getGetKloeQueryKey, 
  useUpdateKloe,
  useCreateEvidence,
  useDeleteEvidence,
  useCreateAction,
  useBulkCreateActions,
  useUpdateAction,
  useDeleteAction,
  useListQuestionnaires,
  getListQuestionnairesQueryKey,
  useCreateQuestionnaire
} from "@workspace/api-client-react";
import { RatingBadge } from "@/components/shared/RatingBadge";
import { StaffMemberPicker } from "@/components/shared/StaffMemberPicker";
import { EmptyState } from "@/components/shared/EmptyState";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { NarrativeAssist } from "@/components/NarrativeAssist";
import { useFeatures } from "@/hooks/use-features";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ArrowLeft, Plus, Files, CheckSquare, Save, Trash2, Edit, AlertCircle, ArrowUpCircle, ArrowDownCircle, Clock, CheckCircle2, ClipboardCheck, ArrowRight, Sparkles } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { useQueryClient } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import * as z from "zod";
import { CQC_RATINGS } from "@/lib/utils";
import { format, isPast } from "date-fns";

const evidenceSchema = z.object({
  title: z.string().min(1, "Title is required"),
  description: z.string().optional(),
  evidenceType: z.string().min(1, "Type is required"),
});

const actionSchema = z.object({
  title: z.string().min(1, "Title is required"),
  description: z.string().optional(),
  priority: z.string().min(1, "Priority is required"),
  status: z.string().min(1, "Status is required"),
  assignee: z.string().optional(),
  dueDate: z.string().optional(),
});

const EVIDENCE_TYPES = [
  "Policy", "Procedure", "Training Record", "Observation", "Survey", "Meeting Minutes", "Audit", "Other"
];

export default function KloeDetail() {
  const features = useFeatures();
  const { id } = useParams<{ id: string }>();
  const kloeId = Number(id);
  const [, setLocation] = useLocation();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  
  const [evidenceOpen, setEvidenceOpen] = useState(false);
  const [actionOpen, setActionOpen] = useState(false);
  const [isEditingNotes, setIsEditingNotes] = useState(false);
  const [notes, setNotes] = useState("");
  const [suggestLoading, setSuggestLoading] = useState(false);
  const [suggestion, setSuggestion] = useState<{ rating: string; explanation: string } | null>(null);
  const [suggestionOpen, setSuggestionOpen] = useState(false);
  const [suggestActionsLoading, setSuggestActionsLoading] = useState(false);
  const [suggestedActions, setSuggestedActions] = useState<{ title: string; description: string; priority: string }[]>([]);
  const [suggestActionsOpen, setSuggestActionsOpen] = useState(false);
  const [addingActionIdx, setAddingActionIdx] = useState<Set<number>>(new Set());
  const [addedActionIdx, setAddedActionIdx] = useState<Set<number>>(new Set());
  const suggestionSessionRef = useRef(0);

  const { data: kloe, isLoading } = useGetKloe(kloeId, {
    query: { enabled: !!kloeId, queryKey: getGetKloeQueryKey(kloeId) }
  });

  const { data: questionnaires } = useListQuestionnaires({ kloeId }, {
    query: { enabled: !!kloeId, queryKey: getListQuestionnairesQueryKey({ kloeId }) }
  });
  const questionnaire = questionnaires?.[0];

  const updateKloe = useUpdateKloe();
  const createEvidence = useCreateEvidence();
  const deleteEvidence = useDeleteEvidence();
  const createAction = useCreateAction();
  const bulkCreateActions = useBulkCreateActions();
  const updateAction = useUpdateAction();
  const deleteAction = useDeleteAction();
  const createQuestionnaire = useCreateQuestionnaire();

  const evidenceForm = useForm<z.infer<typeof evidenceSchema>>({
    resolver: zodResolver(evidenceSchema),
    defaultValues: { title: "", description: "", evidenceType: "" }
  });

  const actionForm = useForm<z.infer<typeof actionSchema>>({
    resolver: zodResolver(actionSchema),
    defaultValues: { title: "", description: "", priority: "Medium", status: "Not Started", assignee: "", dueDate: "" }
  });

  useEffect(() => {
    if (kloe && !isEditingNotes) {
      setNotes(kloe.notes || "");
    }
  }, [kloe, isEditingNotes]);

  const handleRatingChange = (rating: string) => {
    updateKloe.mutate({ id: kloeId, data: { rating } }, {
      onSuccess: () => {
        queryClient.invalidateQueries({ queryKey: getGetKloeQueryKey(kloeId) });
        toast({ title: "Rating updated" });
      }
    });
  };

  const suggestRating = async () => {
    setSuggestLoading(true);
    try {
      const res = await fetch(`/api/kloes/${kloeId}/suggest-rating`, {
        method: "POST",
        credentials: "include",
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({})) as { error?: string };
        toast({ title: body.error ?? "Failed to generate rating", variant: "destructive" });
        return;
      }
      const data = await res.json() as { rating: string; explanation: string };
      setSuggestion(data);
      setSuggestionOpen(true);
    } catch {
      toast({ title: "Network error — please try again", variant: "destructive" });
    } finally {
      setSuggestLoading(false);
    }
  };

  const applysuggestion = () => {
    if (!suggestion) return;
    handleRatingChange(suggestion.rating);
    setSuggestionOpen(false);
    setSuggestion(null);
  };

  const suggestActions = async () => {
    const suggestionSession = suggestionSessionRef.current + 1;
    suggestionSessionRef.current = suggestionSession;
    setSuggestActionsLoading(true);
    setAddedActionIdx(new Set());
    setAddingActionIdx(new Set());
    try {
      const res = await fetch(`/api/kloes/${kloeId}/suggest-actions`, {
        method: "POST",
        credentials: "include",
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({})) as { error?: string };
        if (suggestionSessionRef.current === suggestionSession) {
          toast({ title: body.error ?? "Failed to generate actions", variant: "destructive" });
        }
        return;
      }
      const data = await res.json() as { actions: { title: string; description: string; priority: string }[] };
      if (suggestionSessionRef.current === suggestionSession) {
        setSuggestedActions(data.actions);
        setSuggestActionsOpen(true);
      }
    } catch {
      if (suggestionSessionRef.current === suggestionSession) {
        toast({ title: "Network error — please try again", variant: "destructive" });
      }
    } finally {
      if (suggestionSessionRef.current === suggestionSession) {
        setSuggestActionsLoading(false);
      }
    }
  };

  const addSuggestedAction = (idx: number) => {
    const action = suggestedActions[idx];
    if (!action) return;
    const suggestionSession = suggestionSessionRef.current;
    setAddingActionIdx(prev => new Set(prev).add(idx));
    createAction.mutate(
      { data: { title: action.title, description: action.description, priority: action.priority, status: "Not Started", kloeId } },
      {
        onSuccess: () => {
          queryClient.invalidateQueries({ queryKey: getGetKloeQueryKey(kloeId) });
          if (suggestionSessionRef.current !== suggestionSession) return;
          setAddedActionIdx(prev => new Set(prev).add(idx));
          setAddingActionIdx(prev => { const s = new Set(prev); s.delete(idx); return s; });
        },
        onError: () => {
          if (suggestionSessionRef.current !== suggestionSession) return;
          setAddingActionIdx(prev => { const s = new Set(prev); s.delete(idx); return s; });
          toast({ title: "Failed to add action", variant: "destructive" });
        },
      }
    );
  };

  const addAllSuggestedActions = () => {
    const actionIndexes = suggestedActions
      .map((_, idx) => idx)
      .filter((idx) => !addedActionIdx.has(idx) && !addingActionIdx.has(idx));

    if (actionIndexes.length === 0) return;

    const suggestionSession = suggestionSessionRef.current;
    setAddingActionIdx((prev) => new Set([...prev, ...actionIndexes]));
    bulkCreateActions.mutate(
      {
        data: {
          actions: actionIndexes.map((idx) => {
            const action = suggestedActions[idx];
            return {
              title: action.title,
              description: action.description,
              priority: action.priority,
              status: "Not Started",
              kloeId,
            };
          }),
        },
      },
      {
        onSuccess: (createdActions) => {
          queryClient.invalidateQueries({ queryKey: getGetKloeQueryKey(kloeId) });
          if (suggestionSessionRef.current !== suggestionSession) return;
          setAddedActionIdx((prev) => new Set([...prev, ...actionIndexes]));
          toast({
            title: `${createdActions.length} ${createdActions.length === 1 ? "action" : "actions"} added to the plan`,
          });
        },
        onError: () => {
          if (suggestionSessionRef.current !== suggestionSession) return;
          toast({ title: "Failed to add actions to the plan", variant: "destructive" });
        },
        onSettled: () => {
          if (suggestionSessionRef.current !== suggestionSession) return;
          setAddingActionIdx((prev) => {
            const updated = new Set(prev);
            actionIndexes.forEach((idx) => updated.delete(idx));
            return updated;
          });
        },
      }
    );
  };

  const saveNotes = () => {
    updateKloe.mutate({ id: kloeId, data: { notes } }, {
      onSuccess: () => {
        queryClient.invalidateQueries({ queryKey: getGetKloeQueryKey(kloeId) });
        toast({ title: "Notes saved" });
        setIsEditingNotes(false);
      }
    });
  };

  const onEvidenceSubmit = (values: z.infer<typeof evidenceSchema>) => {
    createEvidence.mutate({ data: { ...values, kloeId } }, {
      onSuccess: () => {
        queryClient.invalidateQueries({ queryKey: getGetKloeQueryKey(kloeId) });
        toast({ title: "Evidence added" });
        setEvidenceOpen(false);
        evidenceForm.reset();
      }
    });
  };

  const onActionSubmit = (values: z.infer<typeof actionSchema>) => {
    const data = {
      ...values,
      dueDate: values.dueDate || undefined,
      kloeId,
    };

    createAction.mutate({ data }, {
      onSuccess: () => {
        queryClient.invalidateQueries({ queryKey: getGetKloeQueryKey(kloeId) });
        toast({ title: "Action added" });
        setActionOpen(false);
        actionForm.reset();
      }
    });
  };

  const handleActionStatusChange = (actionId: number, status: string) => {
    updateAction.mutate({ id: actionId, data: { status } }, {
      onSuccess: () => {
        queryClient.invalidateQueries({ queryKey: getGetKloeQueryKey(kloeId) });
      }
    });
  };

  const handleDeleteEvidence = (evidenceId: number) => {
    if (confirm("Delete this evidence?")) {
      deleteEvidence.mutate({ id: evidenceId }, {
        onSuccess: () => queryClient.invalidateQueries({ queryKey: getGetKloeQueryKey(kloeId) })
      });
    }
  };

  const handleDeleteAction = (actionId: number) => {
    if (confirm("Delete this action?")) {
      deleteAction.mutate({ id: actionId }, {
        onSuccess: () => queryClient.invalidateQueries({ queryKey: getGetKloeQueryKey(kloeId) })
      });
    }
  };

  const getPriorityIcon = (priority: string) => {
    switch (priority) {
      case "High": return <ArrowUpCircle className="w-4 h-4 text-rose-500" />;
      case "Medium": return <AlertCircle className="w-4 h-4 text-amber-500" />;
      case "Low": return <ArrowDownCircle className="w-4 h-4 text-emerald-500" />;
      default: return null;
    }
  };

  const handleStartQuestionnaire = () => {
    createQuestionnaire.mutate({ data: { kloeId } }, {
      onSuccess: (newQ) => {
        setLocation(`/questionnaires/${newQ.id}`);
      }
    });
  };

  if (isLoading) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-8 w-24" />
        <Skeleton className="h-32 w-full" />
        <div className="grid grid-cols-2 gap-6">
          <Skeleton className="h-64" />
          <Skeleton className="h-64" />
        </div>
      </div>
    );
  }

  if (!kloe) {
    return <div>KLOE not found</div>;
  }

  return (
    <div className="space-y-6 pb-20">
      <Link href="/kloes">
        <Button variant="ghost" className="pl-0 text-muted-foreground hover:text-foreground">
          <ArrowLeft className="w-4 h-4 mr-2" /> Back to KLOEs
        </Button>
      </Link>

      <div className="bg-card border rounded-lg p-6 shadow-sm">
        <div className="flex flex-col md:flex-row gap-6 justify-between items-start">
          <div className="space-y-4 max-w-3xl">
            <div className="flex items-center gap-3">
              <Badge variant="secondary" className="font-mono text-sm bg-primary/10 text-primary">{kloe.code}</Badge>
              <span className="text-sm font-medium text-muted-foreground">{kloe.domainName}</span>
            </div>
            <h1 className="text-xl md:text-2xl font-semibold text-foreground leading-snug">{kloe.question}</h1>
          </div>
          
          <div className="flex flex-col shrink-0 min-w-[200px] gap-2">
            <label className="text-sm font-medium text-muted-foreground">Current Rating</label>
            <Select value={kloe.rating || "Not yet rated"} onValueChange={handleRatingChange}>
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="Not yet rated">Not yet rated</SelectItem>
                {CQC_RATINGS.map(r => (
                  <SelectItem key={r} value={r}>{r}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            {features.ai && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => void suggestRating()}
              disabled={suggestLoading}
              className="w-full gap-2 border-primary/30 text-primary hover:bg-primary/5"
            >
              {suggestLoading
                ? <><span className="animate-spin inline-block w-4 h-4 border-2 border-primary border-t-transparent rounded-full" /> Analysing…</>
                : <><Sparkles className="w-4 h-4" /> Suggest Rating with AI</>
              }
            </Button>
            )}
            <div className="mt-1">
               <RatingBadge rating={kloe.rating} />
            </div>
          </div>

          {/* AI Rating Suggestion Dialog */}
          <Dialog open={suggestionOpen} onOpenChange={setSuggestionOpen}>
            <DialogContent className="max-w-md">
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2">
                  <Sparkles className="w-5 h-5 text-primary" /> AI Rating Suggestion
                </DialogTitle>
                <DialogDescription>
                  Based on your evidence, notes, and self-assessment for {kloe.code}
                </DialogDescription>
              </DialogHeader>
              {suggestion && (
                <div className="space-y-4">
                  <div className="rounded-lg border bg-muted/30 p-4 text-center">
                    <p className="text-xs text-muted-foreground mb-1">Suggested rating</p>
                    <RatingBadge rating={suggestion.rating} />
                  </div>
                  <div className="rounded-lg border bg-card p-4">
                    <p className="text-sm text-foreground leading-relaxed">{suggestion.explanation}</p>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    This is a suggestion only — you remain responsible for the final rating. Review it carefully before applying.
                  </p>
                </div>
              )}
              <DialogFooter className="gap-2">
                <Button variant="ghost" onClick={() => setSuggestionOpen(false)}>Dismiss</Button>
                <Button onClick={applysuggestion}>
                  Apply this rating
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </div>

        <div className="mt-8 border-t pt-6">
          <div className="flex flex-col md:flex-row gap-4 items-center justify-between bg-primary/5 rounded-lg p-5 border border-primary/10 mb-8">
            <div className="flex items-start gap-4">
              <div className="w-10 h-10 rounded-full bg-primary/10 text-primary flex items-center justify-center shrink-0">
                <ClipboardCheck className="w-5 h-5" />
              </div>
              <div>
                <h3 className="font-semibold text-foreground">Self-Assessment</h3>
                <p className="text-sm text-muted-foreground">Complete the comprehensive questionnaire to evaluate this KLOE.</p>
                {questionnaire && (
                  <p className="text-xs font-medium mt-1">
                    Status: <span className={questionnaire.status === "complete" ? "text-emerald-600" : "text-amber-600"}>{questionnaire.status === "complete" ? "Completed" : "Draft"}</span>
                    {" • "} {questionnaire.answeredQuestions} / {questionnaire.totalQuestions} answered
                  </p>
                )}
              </div>
            </div>
            <div className="shrink-0 w-full md:w-auto">
              {questionnaire ? (
                <Link href={`/questionnaires/${questionnaire.id}`}>
                  <Button className="w-full md:w-auto" variant={questionnaire.status === "complete" ? "outline" : "default"}>
                    Open Questionnaire <ArrowRight className="w-4 h-4 ml-2" />
                  </Button>
                </Link>
              ) : (
                <Button className="w-full md:w-auto" onClick={handleStartQuestionnaire} disabled={createQuestionnaire.isPending}>
                  Start Self-Assessment <Plus className="w-4 h-4 ml-2" />
                </Button>
              )}
            </div>
          </div>

          <div className="flex items-center justify-between mb-2">
            <div>
              <h3 className="text-sm font-medium text-muted-foreground">General Notes</h3>
              <p className="text-xs text-muted-foreground/60">Free-text notes about this KLOE — separate from the questionnaire questions above.</p>
            </div>
            {!isEditingNotes ? (
              <Button variant="ghost" size="sm" onClick={() => setIsEditingNotes(true)}>
                <Edit className="w-4 h-4 mr-2" /> Edit
              </Button>
            ) : (
              <div className="flex items-center gap-2">
                <Button variant="ghost" size="sm" onClick={() => setIsEditingNotes(false)}>Cancel</Button>
                <Button size="sm" onClick={saveNotes} disabled={updateKloe.isPending}>
                  <Save className="w-4 h-4 mr-2" /> Save
                </Button>
              </div>
            )}
          </div>
          
          {isEditingNotes ? (
            <div className="space-y-2"><Textarea 
              value={notes} 
              onChange={(e) => setNotes(e.target.value)} 
              className="min-h-[120px] font-sans"
              placeholder="Add any general observations, context, or commentary about this KLOE..."
            />
            <NarrativeAssist label="KLOE general observations and notes" value={notes} onApply={setNotes} disabled={updateKloe.isPending} /></div>
          ) : (
            <div className="bg-muted/30 rounded-md p-4 min-h-[60px] text-sm whitespace-pre-wrap border border-border/50">
              {kloe.notes ? kloe.notes : <span className="text-muted-foreground italic">No notes recorded yet.</span>}
            </div>
          )}
        </div>
      </div>

      <Tabs defaultValue="evidence" className="w-full">
        <TabsList className="grid w-full grid-cols-2 max-w-[400px]">
          <TabsTrigger value="evidence">Evidence ({kloe.evidence?.length || 0})</TabsTrigger>
          <TabsTrigger value="actions">Action Plan ({kloe.actions?.length || 0})</TabsTrigger>
        </TabsList>
        
        <TabsContent value="evidence" className="mt-6 space-y-4">
          <div className="flex justify-between items-center">
            <h2 className="text-lg font-semibold">Linked Evidence</h2>
            <Dialog open={evidenceOpen} onOpenChange={setEvidenceOpen}>
              <DialogTrigger asChild>
                <Button size="sm"><Plus className="w-4 h-4 mr-2" /> Add Evidence</Button>
              </DialogTrigger>
              <DialogContent>
                <DialogHeader>
                  <DialogTitle>Add Evidence</DialogTitle>
                  <DialogDescription>Link a piece of evidence to {kloe.code}</DialogDescription>
                </DialogHeader>
                <Form {...evidenceForm}>
                  <form onSubmit={evidenceForm.handleSubmit(onEvidenceSubmit)} className="space-y-4">
                    <FormField
                      control={evidenceForm.control}
                      name="title"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>Title</FormLabel>
                          <FormControl><Input {...field} /></FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                    <FormField
                      control={evidenceForm.control}
                      name="evidenceType"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>Type</FormLabel>
                          <Select onValueChange={field.onChange} defaultValue={field.value}>
                            <FormControl><SelectTrigger><SelectValue placeholder="Select type" /></SelectTrigger></FormControl>
                            <SelectContent>
                              {EVIDENCE_TYPES.map(t => <SelectItem key={t} value={t}>{t}</SelectItem>)}
                            </SelectContent>
                          </Select>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                    <FormField
                      control={evidenceForm.control}
                      name="description"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>Description (Optional)</FormLabel>
                          <FormControl><Textarea {...field} /></FormControl>
                          <NarrativeAssist label="Evidence description" value={field.value ?? ""} onApply={text => evidenceForm.setValue("description", text, { shouldDirty: true })} disabled={createEvidence.isPending} />
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                    <DialogFooter>
                      <Button type="submit" disabled={createEvidence.isPending}>Save Evidence</Button>
                    </DialogFooter>
                  </form>
                </Form>
              </DialogContent>
            </Dialog>
          </div>

          {kloe.evidence && kloe.evidence.length > 0 ? (
            <div className="grid gap-3">
              {kloe.evidence.map(ev => (
                <div key={ev.id} className="flex items-center justify-between p-4 bg-card border rounded-lg shadow-sm">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="font-medium text-foreground">{ev.title}</span>
                      <Badge variant="outline" className="text-xs font-normal">{ev.evidenceType}</Badge>
                    </div>
                    {ev.description && <p className="text-sm text-muted-foreground line-clamp-1">{ev.description}</p>}
                  </div>
                  <Button variant="ghost" size="icon" className="text-muted-foreground hover:text-destructive shrink-0" onClick={() => handleDeleteEvidence(ev.id)}>
                    <Trash2 className="w-4 h-4" />
                  </Button>
                </div>
              ))}
            </div>
          ) : (
            <EmptyState icon={Files} title="No evidence linked" description="Add policies, procedures, or records to demonstrate compliance with this KLOE." />
          )}
        </TabsContent>

        <TabsContent value="actions" className="mt-6 space-y-4">
          {/* Amber banner — only shown for low-rated KLOEs */}
          {features.ai && (kloe.rating === "Requires Improvement" || kloe.rating === "Inadequate") && (
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 rounded-lg border border-amber-200 bg-amber-50/60 dark:border-amber-800/40 dark:bg-amber-900/10 px-4 py-3">
              <div className="flex items-start gap-3">
                <Sparkles className="w-5 h-5 text-amber-600 dark:text-amber-400 mt-0.5 shrink-0" />
                <div>
                  <p className="text-sm font-medium text-amber-900 dark:text-amber-200">AI can suggest improvement actions</p>
                  <p className="text-xs text-amber-700 dark:text-amber-400 mt-0.5">This KLOE is rated <strong>{kloe.rating}</strong>. Let AI generate specific, CQC-appropriate actions based on your identified gaps.</p>
                </div>
              </div>
              <Button
                size="sm"
                variant="outline"
                onClick={() => void suggestActions()}
                disabled={suggestActionsLoading}
                className="shrink-0 border-amber-400 text-amber-800 hover:bg-amber-100 dark:border-amber-700 dark:text-amber-300 dark:hover:bg-amber-900/30"
              >
                {suggestActionsLoading
                  ? <><span className="animate-spin inline-block w-3.5 h-3.5 border-2 border-amber-600 border-t-transparent rounded-full mr-2" /> Generating…</>
                  : <><Sparkles className="w-3.5 h-3.5 mr-2" /> Suggest Actions</>
                }
              </Button>
            </div>
          )}

          <div className="flex justify-between items-center">
            <h2 className="text-lg font-semibold">Improvement Actions</h2>
            <Dialog open={actionOpen} onOpenChange={setActionOpen}>
              <DialogTrigger asChild>
                <Button size="sm"><Plus className="w-4 h-4 mr-2" /> Add Action</Button>
              </DialogTrigger>
              <DialogContent>
                <DialogHeader>
                  <DialogTitle>Add Action</DialogTitle>
                  <DialogDescription>Create an improvement action for {kloe.code}</DialogDescription>
                </DialogHeader>
                <Form {...actionForm}>
                  <form onSubmit={actionForm.handleSubmit(onActionSubmit)} className="space-y-4">
                    <FormField control={actionForm.control} name="title" render={({ field }) => (
                      <FormItem><FormLabel>Action</FormLabel><FormControl><Input {...field} /></FormControl><FormMessage /></FormItem>
                    )} />
                    <div className="grid grid-cols-2 gap-4">
                      <FormField control={actionForm.control} name="priority" render={({ field }) => (
                        <FormItem><FormLabel>Priority</FormLabel>
                          <Select onValueChange={field.onChange} defaultValue={field.value}>
                            <FormControl><SelectTrigger><SelectValue /></SelectTrigger></FormControl>
                            <SelectContent>
                              <SelectItem value="High">High</SelectItem>
                              <SelectItem value="Medium">Medium</SelectItem>
                              <SelectItem value="Low">Low</SelectItem>
                            </SelectContent>
                          </Select><FormMessage />
                        </FormItem>
                      )} />
                      <FormField control={actionForm.control} name="status" render={({ field }) => (
                        <FormItem><FormLabel>Status</FormLabel>
                          <Select onValueChange={field.onChange} defaultValue={field.value}>
                            <FormControl><SelectTrigger><SelectValue /></SelectTrigger></FormControl>
                            <SelectContent>
                              <SelectItem value="Not Started">Not Started</SelectItem>
                              <SelectItem value="In Progress">In Progress</SelectItem>
                              <SelectItem value="Completed">Completed</SelectItem>
                            </SelectContent>
                          </Select><FormMessage />
                        </FormItem>
                      )} />
                    </div>
                    <div className="grid grid-cols-2 gap-4">
                      <FormField control={actionForm.control} name="assignee" render={({ field }) => (
                        <FormItem>
                          <FormLabel>Assignee</FormLabel>
                          <FormControl>
                            <StaffMemberPicker
                              value={field.value ?? ""}
                              onChange={field.onChange}
                              allowUnassigned
                              placeholder="Select person responsible"
                            />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )} />
                      <FormField control={actionForm.control} name="dueDate" render={({ field }) => (
                        <FormItem><FormLabel>Due Date</FormLabel><FormControl><Input type="date" {...field} /></FormControl><FormMessage /></FormItem>
                      )} />
                    </div>
                    <FormField control={actionForm.control} name="description" render={({ field }) => (
                      <FormItem><FormLabel>Details (Optional)</FormLabel><FormControl><Textarea {...field} /></FormControl><NarrativeAssist label="Action details" value={field.value ?? ""} onApply={text => actionForm.setValue("description", text, { shouldDirty: true })} disabled={createAction.isPending} /><FormMessage /></FormItem>
                    )} />
                    <DialogFooter>
                      <Button type="submit" disabled={createAction.isPending}>Save Action</Button>
                    </DialogFooter>
                  </form>
                </Form>
              </DialogContent>
            </Dialog>
          </div>

          {/* AI Action Suggestions Dialog */}
          <Dialog
            open={suggestActionsOpen}
            onOpenChange={(open) => {
              setSuggestActionsOpen(open);
              if (!open) {
                suggestionSessionRef.current += 1;
                setAddedActionIdx(new Set());
                setAddingActionIdx(new Set());
              }
            }}
          >
            <DialogContent className="max-w-lg">
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2">
                  <Sparkles className="w-5 h-5 text-primary" /> AI Suggested Actions
                </DialogTitle>
                <DialogDescription>
                  Based on the current rating and evidence for {kloe.code}. Add the ones that apply.
                </DialogDescription>
              </DialogHeader>
              <div className="space-y-3 max-h-[400px] overflow-y-auto pr-1">
                {suggestedActions.map((action, idx) => (
                  <div key={idx} className={`rounded-lg border p-4 space-y-1 transition-colors ${addedActionIdx.has(idx) ? "bg-emerald-50 border-emerald-200 dark:bg-emerald-950/20" : "bg-card"}`}>
                    <div className="flex items-start justify-between gap-3">
                      <div className="space-y-1 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-medium border rounded-full px-2 py-0.5 bg-background">{action.priority}</span>
                          {addedActionIdx.has(idx) && <span className="text-xs text-emerald-700 font-medium dark:text-emerald-400">✓ Added</span>}
                        </div>
                        <p className="font-medium text-sm">{action.title}</p>
                        <p className="text-xs text-muted-foreground leading-relaxed">{action.description}</p>
                      </div>
                      <Button
                        size="sm"
                        variant={addedActionIdx.has(idx) ? "ghost" : "outline"}
                        disabled={addedActionIdx.has(idx) || addingActionIdx.has(idx)}
                        onClick={() => addSuggestedAction(idx)}
                        className="shrink-0"
                        data-testid={`button-add-suggested-action-${idx}`}
                      >
                        {addingActionIdx.has(idx) ? <span className="animate-spin w-3 h-3 border-2 border-primary border-t-transparent rounded-full" /> : addedActionIdx.has(idx) ? "Added" : "Add"}
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
              <DialogFooter className="gap-2">
                <Button variant="ghost" onClick={() => setSuggestActionsOpen(false)}>Close</Button>
                <Button
                  onClick={addAllSuggestedActions}
                  disabled={bulkCreateActions.isPending || addingActionIdx.size > 0 || suggestedActions.every((_, i) => addedActionIdx.has(i))}
                  data-testid="button-add-all-suggested-actions"
                >
                  {bulkCreateActions.isPending ? "Adding all…" : "Add all to plan"}
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>

          {kloe.actions && kloe.actions.length > 0 ? (
            <div className="grid gap-3">
              {kloe.actions.map(act => {
                const isOverdue = act.dueDate && isPast(new Date(act.dueDate)) && act.status !== "Completed";
                return (
                  <div key={act.id} className={`flex flex-col sm:flex-row gap-4 justify-between sm:items-center p-4 bg-card border rounded-lg shadow-sm ${isOverdue ? 'border-rose-200 bg-rose-50/50 dark:bg-rose-900/10 dark:border-rose-900' : ''}`}>
                    <div className="space-y-2 flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="flex items-center gap-1 text-xs font-medium border rounded-full px-2 py-0.5 bg-background">
                          {getPriorityIcon(act.priority)} {act.priority}
                        </span>
                        {act.status === "Completed" && <Badge variant="secondary" className="bg-emerald-100 text-emerald-800 hover:bg-emerald-100 dark:bg-emerald-900/30 dark:text-emerald-400">Completed</Badge>}
                        {isOverdue && <Badge variant="destructive" className="bg-rose-100 text-rose-800 hover:bg-rose-100 dark:bg-rose-900/30 dark:text-rose-400">Overdue</Badge>}
                      </div>
                      <h4 className={`font-medium ${act.status === 'Completed' ? 'line-through text-muted-foreground' : ''}`}>{act.title}</h4>
                      <div className="flex items-center gap-4 text-xs text-muted-foreground">
                        {act.assignee && <span>Assignee: {act.assignee}</span>}
                        {act.dueDate && <span className="flex items-center gap-1"><Clock className="w-3 h-3" /> Due {format(new Date(act.dueDate), "dd MMM yyyy")}</span>}
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <Select value={act.status} onValueChange={(val) => handleActionStatusChange(act.id, val)}>
                        <SelectTrigger className="w-[140px] h-8 text-xs">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="Not Started">Not Started</SelectItem>
                          <SelectItem value="In Progress">In Progress</SelectItem>
                          <SelectItem value="Completed">Completed</SelectItem>
                        </SelectContent>
                      </Select>
                      <Button variant="ghost" size="icon" className="h-8 w-8 text-muted-foreground hover:text-destructive" onClick={() => handleDeleteAction(act.id)}>
                        <Trash2 className="w-4 h-4" />
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <EmptyState icon={CheckSquare} title="No actions planned" description="Create action plans to address any compliance gaps for this KLOE." />
          )}
        </TabsContent>
      </Tabs>
    </div>
  );
}
