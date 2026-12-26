import { useState } from "react";
import { useAuth } from "@workspace/replit-auth-web";
import { ActionProposals } from "./ActionProposals";
import { Link } from "wouter";
import {
  useListActions,
  useListActionProposals,
  getListActionsQueryKey,
  useUpdateAction,
  useDeleteAction,
} from "@workspace/api-client-react";
import type { Action } from "@workspace/api-client-react";
import { EmptyState } from "@/components/shared/EmptyState";
import { StaffMemberPicker } from "@/components/shared/StaffMemberPicker";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { NarrativeAssist } from "@/components/NarrativeAssist";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Search,
  CheckSquare,
  Clock,
  Filter,
  AlertTriangle,
  ArrowUpCircle,
  AlertCircle,
  ArrowDownCircle,
  Pencil,
  Trash2,
  Loader2,
} from "lucide-react";
import { format, isPast } from "date-fns";
import { useToast } from "@/hooks/use-toast";
import { useQuery, useQueryClient } from "@tanstack/react-query";

const PRIORITIES = ["High", "Medium", "Low"];
const STATUSES = ["Not Started", "In Progress", "Completed", "Overdue"];

function getPriorityIcon(priority: string) {
  switch (priority) {
    case "High": return <ArrowUpCircle className="w-4 h-4 text-rose-500" />;
    case "Medium": return <AlertCircle className="w-4 h-4 text-amber-500" />;
    case "Low": return <ArrowDownCircle className="w-4 h-4 text-emerald-500" />;
    default: return null;
  }
}

function statusClass(status: string) {
  if (status === "Completed") return "bg-emerald-50 border-emerald-200 text-emerald-700";
  if (status === "In Progress") return "bg-blue-50 border-blue-200 text-blue-700";
  if (status === "Overdue") return "bg-rose-50 border-rose-200 text-rose-700";
  return "";
}

interface EditDialogProps {
  action: Action;
  open: boolean;
  onClose: () => void;
}

function EditActionDialog({ action, open, onClose }: EditDialogProps) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const updateAction = useUpdateAction();
  const deleteAction = useDeleteAction();
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);

  const [form, setForm] = useState({
    title: action.title,
    description: action.description ?? "",
    priority: action.priority,
    status: action.status,
    assignee: action.assignee ?? "",
    dueDate: action.dueDate ? action.dueDate.substring(0, 10) : "",
  });

  function field(key: keyof typeof form) {
    return (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
      setForm(f => ({ ...f, [key]: e.target.value }));
  }

  function handleSave() {
    if (!form.title.trim()) {
      toast({ title: "Title is required", variant: "destructive" });
      return;
    }
    updateAction.mutate(
      {
        id: action.id,
        data: {
          title: form.title.trim(),
          description: form.description.trim() || null,
          priority: form.priority,
          status: form.status,
          assignee: form.assignee.trim() || null,
          dueDate: form.dueDate || null,
        },
      },
      {
        onSuccess: () => {
          queryClient.invalidateQueries({ queryKey: getListActionsQueryKey() });
          toast({ title: "Action updated" });
          onClose();
        },
        onError: () => {
          toast({ title: "Failed to save changes", variant: "destructive" });
        },
      }
    );
  }

  function handleDelete() {
    deleteAction.mutate(
      { id: action.id },
      {
        onSuccess: () => {
          queryClient.invalidateQueries({ queryKey: getListActionsQueryKey() });
          toast({ title: "Action deleted" });
          onClose();
        },
        onError: () => {
          toast({ title: "Failed to delete action", variant: "destructive" });
        },
      }
    );
  }

  return (
    <>
      <Dialog open={open} onOpenChange={v => { if (!v) onClose(); }}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Edit Action</DialogTitle>
          </DialogHeader>

          <div className="space-y-4 py-1">
            <div className="space-y-1.5">
              <Label htmlFor="act-title">Title <span className="text-destructive">*</span></Label>
              <Input id="act-title" value={form.title} onChange={field("title")} placeholder="What needs to be done?" />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="act-desc">Description</Label>
              <Textarea
                id="act-desc"
                value={form.description}
                onChange={field("description")}
                placeholder="Additional detail or context…"
                rows={3}
              />
              <NarrativeAssist label="Action description" value={form.description} onApply={text => setForm(f => ({ ...f, description: text }))} />
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label>Priority</Label>
                <Select value={form.priority} onValueChange={v => setForm(f => ({ ...f, priority: v }))}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {PRIORITIES.map(p => (
                      <SelectItem key={p} value={p}>
                        <span className="flex items-center gap-2">{getPriorityIcon(p)} {p}</span>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label>Status</Label>
                <Select value={form.status} onValueChange={v => setForm(f => ({ ...f, status: v }))}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {STATUSES.map(s => <SelectItem key={s} value={s}>{s}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label htmlFor="act-assignee">Assignee</Label>
                <StaffMemberPicker
                  id="act-assignee"
                  value={form.assignee}
                  onChange={(val) => setForm(f => ({ ...f, assignee: val }))}
                  allowUnassigned
                  placeholder="Select person responsible"
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="act-due">Due Date</Label>
                <Input id="act-due" type="date" value={form.dueDate} onChange={field("dueDate")} />
              </div>
            </div>

            <div className="pt-1 text-xs text-muted-foreground">
              KLOE: <span className="font-mono font-medium">{action.kloeCode}</span>
            </div>
          </div>

          <DialogFooter className="flex-row items-center justify-between sm:justify-between gap-2">
            <Button
              variant="ghost"
              size="sm"
              className="text-destructive hover:text-destructive hover:bg-destructive/10"
              onClick={() => setShowDeleteConfirm(true)}
              disabled={deleteAction.isPending}
            >
              <Trash2 className="w-4 h-4 mr-1.5" /> Delete action
            </Button>
            <div className="flex gap-2">
              <Button variant="outline" onClick={onClose} disabled={updateAction.isPending}>Cancel</Button>
              <Button onClick={handleSave} disabled={updateAction.isPending}>
                {updateAction.isPending && <Loader2 className="w-4 h-4 mr-1.5 animate-spin" />}
                Save changes
              </Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={showDeleteConfirm} onOpenChange={setShowDeleteConfirm}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this action?</AlertDialogTitle>
            <AlertDialogDescription>
              "{action.title}" will be permanently removed. This cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={handleDelete}
            >
              {deleteAction.isPending && <Loader2 className="w-4 h-4 mr-1.5 animate-spin" />}
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

export default function ActionPlan() {
  const { user } = useAuth();
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [showArchived, setShowArchived] = useState(false);
  const [editingAction, setEditingAction] = useState<Action | null>(null);
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const { data: activeActions, isLoading: activeLoading } = useListActions(
    statusFilter !== "all" ? { status: statusFilter } : undefined,
    { query: { queryKey: getListActionsQueryKey(statusFilter !== "all" ? { status: statusFilter } : undefined), enabled: !showArchived } }
  );
  const { data: allActionsWithArchived, isLoading: archivedLoading } = useQuery<Array<Action & { archived?: boolean }>>({
    queryKey: ["actions-with-archived", statusFilter],
    enabled: showArchived,
    queryFn: async () => {
      const params = new URLSearchParams({ includeArchived: "true" });
      if (statusFilter !== "all") params.set("status", statusFilter);
      const res = await fetch(`${import.meta.env.BASE_URL}api/actions?${params.toString()}`, { credentials: "include" });
      if (!res.ok) throw new Error("Failed to load actions");
      return res.json();
    },
  });
  const actions: Array<Action & { archived?: boolean }> | undefined = showArchived ? allActionsWithArchived : activeActions;
  const isLoading = showArchived ? archivedLoading : activeLoading;
  const { data: proposals = [] } = useListActionProposals({
    query: { enabled: user?.role === "admin" },
  });

  const updateAction = useUpdateAction();

  const handleStatusChange = (id: number, newStatus: string) => {
    updateAction.mutate(
      { id, data: { status: newStatus } },
      {
        onSuccess: () => {
          queryClient.invalidateQueries({ queryKey: getListActionsQueryKey() });
          toast({ title: "Status updated" });
        },
        onError: () => {
          toast({ title: "Failed to update status", variant: "destructive" });
        },
      }
    );
  };

  const filteredActions = actions?.filter(item => {
    const matchesSearch =
      item.title.toLowerCase().includes(search.toLowerCase()) ||
      (item.description && item.description.toLowerCase().includes(search.toLowerCase())) ||
      (item.assignee && item.assignee.toLowerCase().includes(search.toLowerCase())) ||
      item.kloeCode.toLowerCase().includes(search.toLowerCase());
    return matchesSearch;
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Action Plan</h1>
          <p className="text-muted-foreground mt-2">Manage and track improvement actions across all KLOEs.</p>
        </div>
      </div>
      {user?.role === "admin" && <ActionProposals />}

      <div className="flex flex-col sm:flex-row gap-4 items-center bg-card p-4 rounded-lg border shadow-sm">
        <div className="relative flex-1 w-full">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input
            placeholder="Search actions by title, assignee or KLOE..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-9 w-full bg-background"
          />
        </div>
        <div className="flex items-center gap-2 w-full sm:w-auto">
          <Filter className="h-4 w-4 text-muted-foreground hidden sm:block" />
          <Select value={statusFilter} onValueChange={setStatusFilter}>
            <SelectTrigger className="w-full sm:w-[200px] bg-background">
              <SelectValue placeholder="All Statuses" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Statuses</SelectItem>
              {STATUSES.map(s => <SelectItem key={s} value={s}>{s}</SelectItem>)}
            </SelectContent>
          </Select>
          <Button
            type="button"
            variant={showArchived ? "secondary" : "outline"}
            size="sm"
            onClick={() => setShowArchived((v) => !v)}
            className="whitespace-nowrap"
          >
            {showArchived ? "Showing archived" : "Show archived"}
          </Button>
        </div>
      </div>

      {isLoading ? (
        <div className="space-y-4">
          {[1, 2, 3, 4].map(i => <Skeleton key={i} className="h-24 w-full" />)}
        </div>
      ) : filteredActions && filteredActions.length > 0 ? (
        <div className="grid gap-4">
          {filteredActions.map((action) => {
            const isOverdue =
              action.dueDate &&
              isPast(new Date(action.dueDate)) &&
              action.status !== "Completed";

            return (
              <div
                id={`action-${action.id}`}
                key={action.id}
                className={`group bg-card border rounded-lg p-5 shadow-sm transition-all ${
                  isOverdue
                    ? "border-rose-200 bg-rose-50/30 dark:bg-rose-950/10 dark:border-rose-900/50"
                    : "hover:border-primary/30"
                }`}
              >
                <div className="flex flex-col md:flex-row justify-between gap-6">
                  <div className="flex-1 space-y-2">
                    <div className="flex items-center gap-2 flex-wrap">
                      <Link href={`/kloes/${action.kloeId}`}>
                        <Badge variant="secondary" className="font-mono hover:bg-secondary/80 cursor-pointer">
                          {action.kloeCode}
                        </Badge>
                      </Link>
                      <span className="flex items-center gap-1 text-xs font-medium border rounded-full px-2 py-0.5 bg-background">
                        {getPriorityIcon(action.priority)}
                        {action.priority}
                      </span>
                      {isOverdue && (
                        <span className="flex items-center gap-1 text-xs font-medium text-rose-600 bg-rose-100 border border-rose-200 rounded-full px-2 py-0.5">
                          <AlertTriangle className="w-3 h-3" /> Overdue
                        </span>
                      )}
                      {action.archived && (
                        <Badge variant="secondary" className="bg-slate-200 text-slate-800 text-xs">Archived</Badge>
                      )}
                    </div>

                    <h3 className={`font-semibold text-lg ${action.status === "Completed" ? "line-through text-muted-foreground" : "text-foreground"}`}>
                      {action.title}
                    </h3>
                    {action.auditId && <Link href={`/audits?inspection=${action.auditId}`}
                      className="text-xs underline">Inspection finding · open source audit</Link>}
                    {user?.role === "admin" && proposals.filter(p => p.actionId === action.id).map(p =>
                      <Link key={p.id} href={p.sourceHref} className="block text-xs underline">
                        Approved suggestion · {p.sourceLabel} ({p.sourceRefs.join(", ")})
                      </Link>)}

                    {action.description && (
                      <p className="text-sm text-muted-foreground line-clamp-2">{action.description}</p>
                    )}

                    <div className="flex items-center gap-4 text-xs text-muted-foreground pt-2">
                      {action.assignee && (
                        <span className="flex items-center gap-1">
                          <div className="w-5 h-5 rounded-full bg-primary/10 text-primary flex items-center justify-center font-medium text-[10px]">
                            {action.assignee.substring(0, 2).toUpperCase()}
                          </div>
                          {action.assignee}
                        </span>
                      )}
                      {action.dueDate && (
                        <span className={`flex items-center gap-1 ${isOverdue ? "text-rose-600 font-medium" : ""}`}>
                          <Clock className="w-3 h-3" />
                          Due: {format(new Date(action.dueDate), "dd MMM yyyy")}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-col justify-center shrink-0 w-full md:w-48 gap-2">
                    <Select
                      value={action.status}
                      onValueChange={(val) => handleStatusChange(action.id, val)}
                    >
                      <SelectTrigger className={`w-full ${statusClass(action.status)}`}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {STATUSES.map(s => <SelectItem key={s} value={s}>{s}</SelectItem>)}
                      </SelectContent>
                    </Select>

                    <Button
                      variant="outline"
                      size="sm"
                      className="w-full gap-1.5"
                      onClick={() => setEditingAction(action)}
                    >
                      <Pencil className="w-3.5 h-3.5" /> Edit action
                    </Button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <EmptyState
          icon={CheckSquare}
          title="No actions found"
          description={
            search || statusFilter !== "all"
              ? "No actions match your filters."
              : "There are no actions in the plan yet. Actions are created within individual KLOEs."
          }
        />
      )}

      {editingAction && (
        <EditActionDialog
          action={editingAction}
          open={!!editingAction}
          onClose={() => setEditingAction(null)}
        />
      )}
    </div>
  );
}
