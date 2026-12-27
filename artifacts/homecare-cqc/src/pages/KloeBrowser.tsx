import { useRef, useState } from "react";
import { useFeatures } from "@/hooks/use-features";
import { Link } from "wouter";
import {
  useListKloes,
  getListKloesQueryKey,
  useListDomains,
  getListDomainsQueryKey,
  useCreateAction,
  useBulkCreateActions,
  getListActionsQueryKey,
} from "@workspace/api-client-react";
import type { Kloe } from "@workspace/api-client-react";
import { RatingBadge } from "@/components/shared/RatingBadge";
import { EmptyState } from "@/components/shared/EmptyState";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Search,
  ShieldCheck,
  ChevronRight,
  Filter,
  Sparkles,
  Check,
  Loader2,
} from "lucide-react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useToast } from "@/hooks/use-toast";
import { useQueryClient } from "@tanstack/react-query";

type SuggestedAction = {
  title: string;
  description: string;
  priority: string;
};

export default function KloeBrowser() {
  const features = useFeatures();
  const [search, setSearch] = useState("");
  const [domainFilter, setDomainFilter] = useState<string>("all");
  const [suggestionKloe, setSuggestionKloe] = useState<Kloe | null>(null);
  const [suggestedActions, setSuggestedActions] = useState<SuggestedAction[]>([]);
  const [suggestActionsLoading, setSuggestActionsLoading] = useState(false);
  const [addingActionIdx, setAddingActionIdx] = useState<Set<number>>(new Set());
  const [addedActionIdx, setAddedActionIdx] = useState<Set<number>>(new Set());
  const suggestionRequestRef = useRef(0);
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const createAction = useCreateAction();
  const bulkCreateActions = useBulkCreateActions();

  const { data: kloes, isLoading: isLoadingKloes } = useListKloes(
    domainFilter !== "all" ? { domainId: Number(domainFilter) } : undefined,
    { query: { queryKey: getListKloesQueryKey(domainFilter !== "all" ? { domainId: Number(domainFilter) } : undefined) } }
  );

  const { data: domains, isLoading: isLoadingDomains } = useListDomains({
    query: { queryKey: getListDomainsQueryKey() }
  });

  const filteredKloes = kloes?.filter(kloe => 
    kloe.code.toLowerCase().includes(search.toLowerCase()) || 
    kloe.question.toLowerCase().includes(search.toLowerCase())
  );

  const isLowRated = (rating?: string | null) =>
    rating === "Requires Improvement" || rating === "Inadequate";

  const closeSuggestions = () => {
    suggestionRequestRef.current += 1;
    setSuggestionKloe(null);
    setSuggestedActions([]);
    setSuggestActionsLoading(false);
    setAddingActionIdx(new Set());
    setAddedActionIdx(new Set());
  };

  const suggestActions = async (kloe: Kloe) => {
    const requestId = suggestionRequestRef.current + 1;
    suggestionRequestRef.current = requestId;
    setSuggestionKloe(kloe);
    setSuggestedActions([]);
    setAddedActionIdx(new Set());
    setAddingActionIdx(new Set());
    setSuggestActionsLoading(true);

    try {
      const res = await fetch(`/api/kloes/${kloe.id}/suggest-actions`, {
        method: "POST",
        credentials: "include",
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({})) as { error?: string };
        if (suggestionRequestRef.current === requestId) {
          toast({ title: body.error ?? "Failed to generate actions", variant: "destructive" });
        }
        return;
      }

      const data = await res.json() as { actions?: SuggestedAction[] };
      if (suggestionRequestRef.current === requestId) {
        setSuggestedActions(Array.isArray(data.actions) ? data.actions : []);
      }
    } catch {
      if (suggestionRequestRef.current === requestId) {
        toast({ title: "Network error — please try again", variant: "destructive" });
      }
    } finally {
      if (suggestionRequestRef.current === requestId) {
        setSuggestActionsLoading(false);
      }
    }
  };

  const refreshActionViews = () => {
    queryClient.invalidateQueries({ queryKey: getListKloesQueryKey() });
    queryClient.invalidateQueries({ queryKey: getListActionsQueryKey() });
  };

  const addSuggestedAction = (idx: number) => {
    const action = suggestedActions[idx];
    const kloe = suggestionKloe;
    if (!action || !kloe || addedActionIdx.has(idx) || addingActionIdx.has(idx)) return;

    const requestId = suggestionRequestRef.current;
    setAddingActionIdx(prev => new Set(prev).add(idx));
    createAction.mutate(
      {
        data: {
          title: action.title,
          description: action.description,
          priority: action.priority,
          status: "Not Started",
          kloeId: kloe.id,
        },
      },
      {
        onSuccess: () => {
          if (suggestionRequestRef.current !== requestId) return;
          refreshActionViews();
          setAddedActionIdx(prev => new Set(prev).add(idx));
          setAddingActionIdx(prev => {
            const next = new Set(prev);
            next.delete(idx);
            return next;
          });
          toast({ title: "Action added to the plan" });
        },
        onError: () => {
          if (suggestionRequestRef.current !== requestId) return;
          setAddingActionIdx(prev => {
            const next = new Set(prev);
            next.delete(idx);
            return next;
          });
          toast({ title: "Failed to add action", variant: "destructive" });
        },
      },
    );
  };

  const addAllSuggestedActions = () => {
    const kloe = suggestionKloe;
    if (!kloe || bulkCreateActions.isPending) return;

    const actionIndexes = suggestedActions
      .map((_, idx) => idx)
      .filter(idx => !addedActionIdx.has(idx) && !addingActionIdx.has(idx));
    if (actionIndexes.length === 0) return;

    const requestId = suggestionRequestRef.current;
    setAddingActionIdx(prev => new Set([...prev, ...actionIndexes]));
    bulkCreateActions.mutate(
      {
        data: {
          actions: actionIndexes.map(idx => {
            const action = suggestedActions[idx];
            return {
              title: action.title,
              description: action.description,
              priority: action.priority,
              status: "Not Started",
              kloeId: kloe.id,
            };
          }),
        },
      },
      {
        onSuccess: createdActions => {
          if (suggestionRequestRef.current !== requestId) return;
          refreshActionViews();
          setAddedActionIdx(prev => new Set([...prev, ...actionIndexes]));
          toast({
            title: `${createdActions.length} ${createdActions.length === 1 ? "action" : "actions"} added to the plan`,
          });
        },
        onError: () => {
          if (suggestionRequestRef.current !== requestId) return;
          toast({ title: "Failed to add actions to the plan", variant: "destructive" });
        },
        onSettled: () => {
          if (suggestionRequestRef.current !== requestId) return;
          setAddingActionIdx(prev => {
            const next = new Set(prev);
            actionIndexes.forEach(idx => next.delete(idx));
            return next;
          });
        },
      },
    );
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">KLOEs</h1>
          <p className="text-muted-foreground mt-2">Browse and evaluate Key Lines of Enquiry.</p>
        </div>
      </div>

      <div className="flex flex-col sm:flex-row gap-4 items-center bg-card p-4 rounded-lg border shadow-sm">
        <div className="relative flex-1 w-full">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input 
            placeholder="Search KLOEs by code or question..." 
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-9 w-full bg-background"
          />
        </div>
        <div className="flex items-center gap-2 w-full sm:w-auto">
          <Filter className="h-4 w-4 text-muted-foreground hidden sm:block" />
          <Select value={domainFilter} onValueChange={setDomainFilter}>
            <SelectTrigger className="w-full sm:w-[200px] bg-background">
              <SelectValue placeholder="All Domains" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Domains</SelectItem>
              {domains?.map(domain => (
                <SelectItem key={domain.id} value={domain.id.toString()}>{domain.name}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      {isLoadingKloes ? (
        <div className="space-y-4">
          {[1, 2, 3, 4, 5].map(i => <Skeleton key={i} className="h-24 w-full" />)}
        </div>
      ) : filteredKloes && filteredKloes.length > 0 ? (
        <div className="grid gap-4">
          {filteredKloes.map((kloe) => (
            <div key={kloe.id} className="group block bg-card border rounded-lg p-5 shadow-sm hover:border-primary/50 hover:shadow-md transition-all">
              <div className="flex items-start justify-between gap-4">
                <Link href={`/kloes/${kloe.id}`} className="flex-1 min-w-0 space-y-2">
                    <div className="flex items-center gap-3">
                      <Badge variant="secondary" className="font-mono text-sm bg-primary/10 text-primary hover:bg-primary/20">{kloe.code}</Badge>
                      <span className="text-sm font-medium text-muted-foreground">{kloe.domainName}</span>
                    </div>
                    <p className="text-foreground font-medium text-base group-hover:text-primary transition-colors line-clamp-2">
                      {kloe.question}
                    </p>
                    <div className="flex items-center gap-4 text-sm text-muted-foreground">
                      <span>{kloe.evidenceCount} Evidence</span>
                      <span>{kloe.actionCount} Actions</span>
                    </div>
                </Link>
                <div className="flex flex-col items-end gap-3 shrink-0">
                  <RatingBadge rating={kloe.rating} />
                  {features.ai && isLowRated(kloe.rating) && (
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button
                          type="button"
                          variant="outline"
                          size="icon"
                          className="h-8 w-8 border-amber-300 text-amber-700 hover:bg-amber-50 hover:text-amber-800 dark:border-amber-700 dark:text-amber-300 dark:hover:bg-amber-900/30"
                          aria-label={`Suggest actions for ${kloe.code}`}
                          disabled={suggestActionsLoading && suggestionKloe?.id === kloe.id}
                          onClick={() => void suggestActions(kloe)}
                        >
                          {suggestActionsLoading && suggestionKloe?.id === kloe.id
                            ? <Loader2 className="h-4 w-4 animate-spin" />
                            : <Sparkles className="h-4 w-4" />}
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent>Suggest Actions</TooltipContent>
                    </Tooltip>
                  )}
                  <Link href={`/kloes/${kloe.id}`}>
                    <Button variant="ghost" size="sm" className="opacity-0 group-hover:opacity-100 transition-opacity">
                      View Details <ChevronRight className="ml-1 w-4 h-4" />
                    </Button>
                  </Link>
                </div>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <EmptyState 
          icon={ShieldCheck}
          title="No KLOEs found"
          description={search ? "Try adjusting your search terms or filters." : "There are no KLOEs available in this domain."}
        />
      )}

      <Sheet
        open={!!suggestionKloe}
        onOpenChange={open => {
          if (!open) closeSuggestions();
        }}
      >
        <SheetContent className="w-full overflow-y-auto sm:max-w-lg">
          <SheetHeader className="pr-8">
            <SheetTitle className="flex items-center gap-2">
              <Sparkles className="h-5 w-5 text-primary" /> AI Suggested Actions
            </SheetTitle>
            {suggestionKloe && (
              <SheetDescription>
                {suggestionKloe.code} · {suggestionKloe.domainName}. Review the suggested actions and add the ones that apply.
              </SheetDescription>
            )}
          </SheetHeader>

          {suggestionKloe && (
            <div className="mt-5 space-y-4">
              <div className="rounded-lg border bg-muted/30 p-3">
                <p className="text-xs font-medium text-muted-foreground mb-1">KLOE question</p>
                <p className="text-sm font-medium leading-relaxed">{suggestionKloe.question}</p>
              </div>

              {suggestActionsLoading ? (
                <div className="flex items-center justify-center gap-2 py-12 text-sm text-muted-foreground">
                  <Loader2 className="h-4 w-4 animate-spin text-primary" />
                  Generating practical improvement actions…
                </div>
              ) : suggestedActions.length > 0 ? (
                <div className="space-y-3">
                  {suggestedActions.map((action, idx) => {
                    const isAdded = addedActionIdx.has(idx);
                    const isAdding = addingActionIdx.has(idx);
                    return (
                      <div
                        key={`${action.title}-${idx}`}
                        className={`rounded-lg border p-4 space-y-2 transition-colors ${isAdded ? "border-emerald-200 bg-emerald-50 dark:border-emerald-800/50 dark:bg-emerald-950/20" : "bg-card"}`}
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0 space-y-2">
                            <div className="flex items-center gap-2">
                              <span className="text-xs font-medium border rounded-full px-2 py-0.5 bg-background">{action.priority}</span>
                              {isAdded && <span className="flex items-center gap-1 text-xs font-medium text-emerald-700 dark:text-emerald-400"><Check className="h-3 w-3" /> Added</span>}
                            </div>
                            <p className="text-sm font-medium">{action.title}</p>
                            <p className="text-xs leading-relaxed text-muted-foreground">{action.description}</p>
                          </div>
                          <Button
                            type="button"
                            size="sm"
                            variant={isAdded ? "ghost" : "outline"}
                            disabled={isAdded || isAdding}
                            onClick={() => addSuggestedAction(idx)}
                            className="shrink-0"
                          >
                            {isAdding ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : isAdded ? "Added" : "Add"}
                          </Button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <p className="py-8 text-center text-sm text-muted-foreground">
                  No suggestions were returned. Please try again.
                </p>
              )}
            </div>
          )}

          <SheetFooter className="mt-6 gap-2 sm:flex-row">
            <Button type="button" variant="ghost" onClick={closeSuggestions}>Close</Button>
            <Button
              type="button"
              onClick={addAllSuggestedActions}
              disabled={
                suggestActionsLoading ||
                bulkCreateActions.isPending ||
                addingActionIdx.size > 0 ||
                suggestedActions.length === 0 ||
                suggestedActions.every((_, idx) => addedActionIdx.has(idx))
              }
            >
              {bulkCreateActions.isPending ? "Adding all…" : "Add all to plan"}
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>
    </div>
  );
}
