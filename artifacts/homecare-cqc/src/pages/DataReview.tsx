import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "wouter";
import { useAuth } from "@workspace/replit-auth-web";
import {
  getListActionsQueryKey,
  getListAuditsQueryKey,
  getListEvidenceQueryKey,
  getListKloesQueryKey,
  getListResponsiveCareRecordsQueryKey,
  getGetDashboardSummaryQueryKey,
} from "@workspace/api-client-react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Skeleton } from "@/components/ui/skeleton";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import {
  Archive,
  CheckCircle2,
  ExternalLink,
  Eye,
  RotateCcw,
  Search,
  ShieldAlert,
} from "lucide-react";

type RecordType = "action" | "evidence" | "audit" | "responsive_care";
type Decision = "confirmed_real" | "archived" | "misfiled_hr";

interface DataReviewItem {
  recordType: RecordType;
  recordId: number;
  title: string;
  subtitle: string | null;
  date: string | null;
  status: string | null;
  reasons: string[];
  detail: string | null;
  href: string;
  decision: Decision | null;
  decisionNote: string | null;
  decidedByName: string | null;
  decidedAt: string | null;
}

interface DataReviewResponse {
  items: DataReviewItem[];
  counts: {
    total: number;
    pending: number;
    confirmedReal: number;
    archived: number;
  };
}

const TYPE_LABELS: Record<RecordType, string> = {
  action: "Action Plan",
  evidence: "Evidence Library",
  audit: "Audit Log",
  responsive_care: "Responsive Care",
};

function formatUkDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (match) return `${match[3]}/${match[2]}/${match[1]}`;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const dd = String(d.getDate()).padStart(2, "0");
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  return `${dd}/${mm}/${d.getFullYear()}`;
}

function decisionBadge(decision: Decision | null) {
  if (decision === "confirmed_real") {
    return (
      <Badge className="bg-emerald-100 text-emerald-800 border-emerald-200 hover:bg-emerald-100">
        Confirmed real
      </Badge>
    );
  }
  if (decision === "archived") {
    return (
      <Badge variant="secondary" className="bg-slate-200 text-slate-800 hover:bg-slate-200">
        Archived
      </Badge>
    );
  }
  if (decision === "misfiled_hr") {
    return (
      <Badge variant="outline" className="bg-rose-50 text-rose-800 border-rose-200">
        Misfiled — Staff/HR
      </Badge>
    );
  }
  return (
    <Badge variant="outline" className="bg-amber-50 text-amber-800 border-amber-200">
      Needs review
    </Badge>
  );
}

export default function DataReview() {
  const { user } = useAuth();
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const [typeFilter, setTypeFilter] = useState<string>("all");
  const [decisionFilter, setDecisionFilter] = useState<string>("all");
  const [search, setSearch] = useState("");
  const [inspecting, setInspecting] = useState<DataReviewItem | null>(null);
  const [noteDraft, setNoteDraft] = useState("");

  const { data, isLoading, isError, error } = useQuery<DataReviewResponse>({
    queryKey: ["data-review"],
    enabled: user?.role === "admin",
    queryFn: async () => {
      const res = await fetch(`${import.meta.env.BASE_URL}api/data-review`, { credentials: "include" });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || "Unable to load data review items.");
      }
      return res.json();
    },
  });

  const decideMutation = useMutation({
    mutationFn: async (vars: {
      recordType: RecordType;
      recordId: number;
      decision: "confirmed_real" | "archived" | "restore";
      note?: string | null;
    }) => {
      const res = await fetch(
        `${import.meta.env.BASE_URL}api/data-review/${vars.recordType}/${vars.recordId}/decision`,
        {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ decision: vars.decision, note: vars.note ?? null }),
        },
      );
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || "Could not save review decision.");
      }
      return res.json();
    },
    onSuccess: (_data, vars) => {
      queryClient.invalidateQueries({ queryKey: ["data-review"] });
      queryClient.invalidateQueries({ queryKey: getListActionsQueryKey() });
      queryClient.invalidateQueries({ queryKey: getListEvidenceQueryKey() });
      queryClient.invalidateQueries({ queryKey: getListAuditsQueryKey() });
      queryClient.invalidateQueries({ queryKey: getListResponsiveCareRecordsQueryKey() });
      queryClient.invalidateQueries({ queryKey: getListKloesQueryKey() });
      queryClient.invalidateQueries({ queryKey: getGetDashboardSummaryQueryKey() });
      queryClient.invalidateQueries({ queryKey: ["actions-with-archived"] });
      queryClient.invalidateQueries({ queryKey: ["evidence-with-archived"] });
      queryClient.invalidateQueries({ queryKey: ["audits-with-archived"] });
      queryClient.invalidateQueries({ queryKey: ["responsive-care-with-archived"] });

      const message =
        vars.decision === "confirmed_real"
          ? "Marked as confirmed real."
          : vars.decision === "archived"
            ? "Archived out of active CQC evidence."
            : "Restored to pending review.";
      toast({ title: message });
      setInspecting(null);
      setNoteDraft("");
    },
    onError: (err: Error) => {
      toast({ title: "Decision failed", description: err.message, variant: "destructive" });
    },
  });

  const filteredItems = useMemo(() => {
    const items = data?.items ?? [];
    const q = search.trim().toLowerCase();
    return items.filter((item) => {
      if (typeFilter !== "all" && item.recordType !== typeFilter) return false;
      if (decisionFilter === "pending" && item.decision !== null) return false;
      if (decisionFilter === "confirmed_real" && item.decision !== "confirmed_real") return false;
      if (decisionFilter === "archived" && item.decision !== "archived") return false;
      if (q) {
        return (
          item.title.toLowerCase().includes(q) ||
          (item.subtitle && item.subtitle.toLowerCase().includes(q)) ||
          item.reasons.some((r) => r.toLowerCase().includes(q)) ||
          String(item.recordId).includes(q)
        );
      }
      return true;
    });
  }, [data, typeFilter, decisionFilter, search]);

  if (user?.role !== "admin") {
    return (
      <div className="max-w-lg mx-auto py-16 text-center space-y-2">
        <h1 className="text-xl font-semibold">Manager access only</h1>
        <p className="text-sm text-muted-foreground">
          Data Review is only available to registered managers.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-bold tracking-tight">Data Review</h1>
        <p className="text-muted-foreground mt-2">
          Review suspected sample, seed, or legacy records before inspection. Nothing is deleted or altered: confirming a
          Responsive Care seed record includes it in the whole-service AI review, and archiving hides a record from active
          CQC lists, dashboard counts, and AI reviews while keeping it restorable at any time.
        </p>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Card>
          <CardContent className="p-4">
            <p className="text-xs font-medium text-muted-foreground uppercase tracking-wider">Flagged total</p>
            <p className="text-2xl font-bold mt-1">{data?.counts.total ?? 0}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs font-medium text-amber-700 uppercase tracking-wider">Needs review</p>
            <p className="text-2xl font-bold mt-1 text-amber-800">{data?.counts.pending ?? 0}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs font-medium text-emerald-700 uppercase tracking-wider">Confirmed real</p>
            <p className="text-2xl font-bold mt-1 text-emerald-800">{data?.counts.confirmedReal ?? 0}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs font-medium text-slate-600 uppercase tracking-wider">Archived</p>
            <p className="text-2xl font-bold mt-1 text-slate-700">{data?.counts.archived ?? 0}</p>
          </CardContent>
        </Card>
      </div>

      <div className="flex flex-col md:flex-row gap-3 items-stretch md:items-center bg-card p-4 rounded-lg border shadow-sm">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input
            placeholder="Search by title, client, ID, or reason..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-9 bg-background"
          />
        </div>
        <Select value={typeFilter} onValueChange={setTypeFilter}>
          <SelectTrigger className="w-full md:w-[190px] bg-background">
            <SelectValue placeholder="All record types" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All record types</SelectItem>
            <SelectItem value="action">Action Plan</SelectItem>
            <SelectItem value="evidence">Evidence Library</SelectItem>
            <SelectItem value="audit">Audit Log</SelectItem>
            <SelectItem value="responsive_care">Responsive Care</SelectItem>
          </SelectContent>
        </Select>
        <Select value={decisionFilter} onValueChange={setDecisionFilter}>
          <SelectTrigger className="w-full md:w-[180px] bg-background">
            <SelectValue placeholder="All decisions" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All decisions</SelectItem>
            <SelectItem value="pending">Needs review</SelectItem>
            <SelectItem value="confirmed_real">Confirmed real</SelectItem>
            <SelectItem value="archived">Archived</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {isError && (
        <div role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 p-4 text-sm text-destructive">
          {(error as Error)?.message ?? "Could not load flagged records."}
        </div>
      )}

      {isLoading ? (
        <div className="space-y-3">
          {[1, 2, 3, 4].map((i) => (
            <Skeleton key={i} className="h-24 w-full" />
          ))}
        </div>
      ) : filteredItems.length === 0 ? (
        <Card>
          <CardContent className="py-12 text-center space-y-2">
            <ShieldAlert className="w-8 h-8 mx-auto text-muted-foreground" />
            <p className="font-medium">No matching records</p>
            <p className="text-sm text-muted-foreground">
              Adjust your filters or search text to see other flagged records.
            </p>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-3">
          {filteredItems.map((item) => (
            <Card key={`${item.recordType}:${item.recordId}`} className="shadow-sm">
              <CardContent className="p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                <div className="space-y-1.5 min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant="outline" className="font-mono text-xs">
                      {TYPE_LABELS[item.recordType]} #{item.recordId}
                    </Badge>
                    {decisionBadge(item.decision)}
                    {item.status && (
                      <Badge variant="secondary" className="text-xs font-normal">
                        {item.status}
                      </Badge>
                    )}
                    <span className="text-xs text-muted-foreground">
                      Date: {formatUkDate(item.date)}
                    </span>
                  </div>

                  <div className="font-semibold text-base truncate">{item.title}</div>
                  {item.subtitle && (
                    <p className="text-xs text-muted-foreground">{item.subtitle}</p>
                  )}

                  <ul className="text-xs text-amber-900 bg-amber-50/80 border border-amber-200/70 rounded px-2.5 py-1.5 space-y-0.5">
                    {item.reasons.map((reason, idx) => (
                      <li key={idx}>Flagged: {reason}</li>
                    ))}
                  </ul>

                  {item.decidedByName && item.decidedAt && (
                    <p className="text-xs text-muted-foreground">
                      Decided by {item.decidedByName} on {formatUkDate(item.decidedAt)}
                      {item.decisionNote ? ` — “${item.decisionNote}”` : ""}
                    </p>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setInspecting(item);
                      setNoteDraft(item.decisionNote ?? "");
                    }}
                  >
                    <Eye className="w-4 h-4 mr-1.5" />
                    Inspect
                  </Button>
                  <Button size="sm" variant="ghost" asChild>
                    <Link href={item.href}>
                      <ExternalLink className="w-4 h-4 mr-1.5" />
                      Open
                    </Link>
                  </Button>
                  {item.decision !== "confirmed_real" && (
                    <Button
                      size="sm"
                      variant="outline"
                      className="text-emerald-700 border-emerald-200 hover:bg-emerald-50"
                      disabled={decideMutation.isPending}
                      onClick={() =>
                        decideMutation.mutate({
                          recordType: item.recordType,
                          recordId: item.recordId,
                          decision: "confirmed_real",
                        })
                      }
                    >
                      <CheckCircle2 className="w-4 h-4 mr-1.5" />
                      Confirm as real
                    </Button>
                  )}
                  {item.decision !== "archived" && (
                    <Button
                      size="sm"
                      variant="outline"
                      className="text-slate-700 border-slate-300 hover:bg-slate-100"
                      disabled={decideMutation.isPending}
                      onClick={() =>
                        decideMutation.mutate({
                          recordType: item.recordType,
                          recordId: item.recordId,
                          decision: "archived",
                        })
                      }
                    >
                      <Archive className="w-4 h-4 mr-1.5" />
                      Archive
                    </Button>
                  )}
                  {item.decision !== null && (
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={decideMutation.isPending}
                      onClick={() =>
                        decideMutation.mutate({
                          recordType: item.recordType,
                          recordId: item.recordId,
                          decision: "restore",
                        })
                      }
                    >
                      <RotateCcw className="w-4 h-4 mr-1.5" />
                      Restore to review
                    </Button>
                  )}
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <Dialog open={Boolean(inspecting)} onOpenChange={(open) => !open && setInspecting(null)}>
        <DialogContent className="sm:max-w-[540px]">
          {inspecting && (
            <>
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2 flex-wrap">
                  <span>{inspecting.title}</span>
                  {decisionBadge(inspecting.decision)}
                </DialogTitle>
                <DialogDescription>
                  {TYPE_LABELS[inspecting.recordType]} #{inspecting.recordId} · Date: {formatUkDate(inspecting.date)}
                  {inspecting.status ? ` · Status: ${inspecting.status}` : ""}
                </DialogDescription>
              </DialogHeader>

              <div className="space-y-4 py-2 text-sm">
                <div>
                  <p className="font-medium text-xs uppercase tracking-wider text-muted-foreground mb-1">
                    Why this item was flagged
                  </p>
                  <ul className="list-disc pl-5 space-y-1 text-amber-900">
                    {inspecting.reasons.map((reason, idx) => (
                      <li key={idx}>{reason}</li>
                    ))}
                  </ul>
                </div>

                {inspecting.detail && (
                  <div>
                    <p className="font-medium text-xs uppercase tracking-wider text-muted-foreground mb-1">
                      Record detail (read-only)
                    </p>
                    <p className="whitespace-pre-wrap rounded-md border bg-muted/40 p-3 text-sm max-h-48 overflow-y-auto">
                      {inspecting.detail}
                    </p>
                  </div>
                )}

                <div className="space-y-1.5">
                  <Label htmlFor="review-note">Manager note (optional)</Label>
                  <Textarea
                    id="review-note"
                    value={noteDraft}
                    onChange={(e) => setNoteDraft(e.target.value)}
                    placeholder="Record why this item was confirmed as genuine care evidence or archived..."
                    rows={3}
                  />
                </div>
              </div>

              <DialogFooter className="flex-wrap gap-2 sm:justify-between">
                <Button variant="ghost" asChild>
                  <Link href={inspecting.href}>
                    <ExternalLink className="w-4 h-4 mr-1.5" />
                    Open source record
                  </Link>
                </Button>
                <div className="flex flex-wrap gap-2">
                  {inspecting.decision !== null && (
                    <Button
                      variant="outline"
                      disabled={decideMutation.isPending}
                      onClick={() =>
                        decideMutation.mutate({
                          recordType: inspecting.recordType,
                          recordId: inspecting.recordId,
                          decision: "restore",
                        })
                      }
                    >
                      <RotateCcw className="w-4 h-4 mr-1.5" />
                      Restore to review
                    </Button>
                  )}
                  <Button
                    variant="outline"
                    disabled={decideMutation.isPending}
                    onClick={() =>
                      decideMutation.mutate({
                        recordType: inspecting.recordType,
                        recordId: inspecting.recordId,
                        decision: "archived",
                        note: noteDraft.trim() || null,
                      })
                    }
                  >
                    <Archive className="w-4 h-4 mr-1.5" />
                    Archive
                  </Button>
                  <Button
                    disabled={decideMutation.isPending}
                    onClick={() =>
                      decideMutation.mutate({
                        recordType: inspecting.recordType,
                        recordId: inspecting.recordId,
                        decision: "confirmed_real",
                        note: noteDraft.trim() || null,
                      })
                    }
                  >
                    <CheckCircle2 className="w-4 h-4 mr-1.5" />
                    Confirm as real
                  </Button>
                </div>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
