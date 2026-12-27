import { useState } from "react";
import { Link } from "wouter";
import {
  useListEvidence,
  useListKloes,
  getListEvidenceQueryKey,
  getListResponsiveCareRecordsQueryKey,
  useDeleteEvidence,
  useCreateEvidence,
} from "@workspace/api-client-react";
import { EmptyState } from "@/components/shared/EmptyState";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { NarrativeAssist } from "@/components/NarrativeAssist";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useToast } from "@/hooks/use-toast";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { Evidence } from "@workspace/api-client-react";
import {
  Search,
  Files,
  FileText,
  FileSpreadsheet,
  Eye,
  MessageSquare,
  ClipboardCheck,
  LayoutList,
  MoreHorizontal,
  ExternalLink,
  Filter,
  Plus,
} from "lucide-react";
import { format } from "date-fns";

const EVIDENCE_TYPES = [
  "Policy", "Procedure", "Training Record", "Observation",
  "Survey", "Meeting Minutes", "Audit", "Other",
];

function getTypeIcon(type: string) {
  switch (type) {
    case "Policy":
    case "Procedure": return <FileText className="w-4 h-4" />;
    case "Training Record": return <LayoutList className="w-4 h-4" />;
    case "Observation": return <Eye className="w-4 h-4" />;
    case "Survey": return <MessageSquare className="w-4 h-4" />;
    case "Meeting Minutes": return <FileSpreadsheet className="w-4 h-4" />;
    case "Audit": return <ClipboardCheck className="w-4 h-4" />;
    default: return <Files className="w-4 h-4" />;
  }
}

function AddEvidenceDialog({ onAdded }: { onAdded: () => void }) {
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [evidenceType, setEvidenceType] = useState("");
  const [kloeId, setKloeId] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const { toast } = useToast();
  const createEvidence = useCreateEvidence();
  const { data: kloes } = useListKloes();

  function reset() {
    setTitle(""); setDescription(""); setEvidenceType(""); setKloeId("");
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!title || !evidenceType || !kloeId) return;
    setSubmitting(true);
    createEvidence.mutate(
      { data: { title, description: description || undefined, evidenceType, kloeId: Number(kloeId) } },
      {
        onSuccess: () => {
          toast({ title: "Evidence added" });
          setOpen(false);
          reset();
          onAdded();
        },
        onError: () => {
          toast({ title: "Failed to add evidence", variant: "destructive" });
        },
        onSettled: () => setSubmitting(false),
      }
    );
  }

  return (
    <Dialog open={open} onOpenChange={v => { setOpen(v); if (!v) reset(); }}>
      <DialogTrigger asChild>
        <Button>
          <Plus className="w-4 h-4 mr-2" /> Add Evidence
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Add Evidence</DialogTitle>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-4 pt-1">
          <div className="space-y-1.5">
            <Label htmlFor="ev-title">Title <span className="text-destructive">*</span></Label>
            <Input
              id="ev-title"
              value={title}
              onChange={e => setTitle(e.target.value)}
              placeholder="e.g. Safeguarding Policy v3"
              required
              autoFocus
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="ev-type">Evidence type <span className="text-destructive">*</span></Label>
            <Select value={evidenceType} onValueChange={setEvidenceType} required>
              <SelectTrigger id="ev-type">
                <SelectValue placeholder="Select type…" />
              </SelectTrigger>
              <SelectContent>
                {EVIDENCE_TYPES.map(t => <SelectItem key={t} value={t}>{t}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="ev-kloe">KLOE <span className="text-destructive">*</span></Label>
            <Select value={kloeId} onValueChange={setKloeId} required>
              <SelectTrigger id="ev-kloe">
                <SelectValue placeholder="Select KLOE…" />
              </SelectTrigger>
              <SelectContent className="max-h-60">
                {kloes?.sort((a, b) => a.code.localeCompare(b.code)).map(k => (
                  <SelectItem key={k.id} value={String(k.id)}>
                    <span className="font-mono text-xs mr-2">{k.code}</span>
                    <span className="text-xs text-muted-foreground line-clamp-1">{k.domainName}</span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="ev-desc">Description <span className="text-muted-foreground font-normal">(optional)</span></Label>
            <Textarea
              id="ev-desc"
              value={description}
              onChange={e => setDescription(e.target.value)}
              placeholder="Brief description of what this evidence shows…"
              className="min-h-[80px] resize-none"
            />
            <NarrativeAssist label="Evidence description" value={description} onApply={setDescription} disabled={submitting} />
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            <Button type="submit" disabled={submitting || !title || !evidenceType || !kloeId}>
              {submitting ? "Adding…" : "Add Evidence"}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export default function EvidenceLibrary() {
  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState<string>("all");
  const [showArchived, setShowArchived] = useState(false);
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const { data: activeEvidence, isLoading: activeLoading } = useListEvidence(undefined, {
    query: { queryKey: getListEvidenceQueryKey(), enabled: !showArchived },
  });
  const { data: evidenceWithArchived, isLoading: archivedLoading } = useQuery<Array<Evidence & { archived?: boolean }>>({
    queryKey: ["evidence-with-archived"],
    enabled: showArchived,
    queryFn: async () => {
      const res = await fetch(`${import.meta.env.BASE_URL}api/evidence?includeArchived=true`, { credentials: "include" });
      if (!res.ok) throw new Error("Failed to load evidence");
      return res.json();
    },
  });
  const evidence: Array<Evidence & { archived?: boolean }> | undefined = showArchived ? evidenceWithArchived : activeEvidence;
  const isLoading = showArchived ? archivedLoading : activeLoading;

  const deleteEvidence = useDeleteEvidence();

  const handleDelete = (id: number) => {
    if (confirm("Are you sure you want to delete this evidence?")) {
      deleteEvidence.mutate({ id }, {
        onSuccess: () => {
          queryClient.invalidateQueries({ queryKey: getListEvidenceQueryKey() });
          queryClient.invalidateQueries({ queryKey: getListResponsiveCareRecordsQueryKey() });
          toast({ title: "Evidence deleted" });
        },
        onError: () => toast({ title: "Failed to delete evidence", variant: "destructive" }),
      });
    }
  };

  const filteredEvidence = evidence?.filter(item => {
    const matchesSearch =
      item.title.toLowerCase().includes(search.toLowerCase()) ||
      (item.description && item.description.toLowerCase().includes(search.toLowerCase())) ||
      item.kloeCode.toLowerCase().includes(search.toLowerCase());
    const matchesType = typeFilter === "all" || item.evidenceType === typeFilter;
    return matchesSearch && matchesType;
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Evidence Library</h1>
          <p className="text-muted-foreground mt-2">All evidence documents linked to KLOEs.</p>
        </div>
        <AddEvidenceDialog onAdded={() => queryClient.invalidateQueries({ queryKey: getListEvidenceQueryKey() })} />
      </div>

      <div className="flex flex-col sm:flex-row gap-4 items-center bg-card p-4 rounded-lg border shadow-sm">
        <div className="relative flex-1 w-full">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input
            placeholder="Search evidence by title, description or KLOE..."
            value={search}
            onChange={e => setSearch(e.target.value)}
            className="pl-9 w-full bg-background"
          />
        </div>
        <div className="flex items-center gap-2 w-full sm:w-auto">
          <Filter className="h-4 w-4 text-muted-foreground hidden sm:block" />
          <Select value={typeFilter} onValueChange={setTypeFilter}>
            <SelectTrigger className="w-full sm:w-[200px] bg-background">
              <SelectValue placeholder="All Types" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Types</SelectItem>
              {EVIDENCE_TYPES.map(type => (
                <SelectItem key={type} value={type}>{type}</SelectItem>
              ))}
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
          {[1, 2, 3, 4].map(i => <Skeleton key={i} className="h-20 w-full" />)}
        </div>
      ) : filteredEvidence && filteredEvidence.length > 0 ? (
        <div className="bg-card border rounded-lg shadow-sm overflow-hidden">
          <div className="grid grid-cols-12 gap-4 p-4 font-medium text-sm text-muted-foreground border-b bg-muted/30">
            <div className="col-span-12 md:col-span-5">Document</div>
            <div className="col-span-4 md:col-span-2 hidden md:block">Type</div>
            <div className="col-span-4 md:col-span-2 hidden md:block">KLOE</div>
            <div className="col-span-4 md:col-span-2 hidden md:block">Added</div>
            <div className="col-span-1" />
          </div>
          <div className="divide-y divide-border">
            {filteredEvidence.map(item => (
              <div key={item.id} className="grid grid-cols-12 gap-4 p-4 items-center hover:bg-muted/10 transition-colors">
                <div className="col-span-11 md:col-span-5">
                  <div className="font-medium text-foreground flex items-center gap-2 flex-wrap">
                    <span>{item.title}</span>
                    {item.archived && <Badge variant="secondary" className="bg-slate-200 text-slate-800 text-xs">Archived</Badge>}
                  </div>
                  {item.description && (
                    <div className="text-sm text-muted-foreground line-clamp-1 mt-0.5">{item.description}</div>
                  )}
                  <div className="flex gap-2 mt-2 md:hidden">
                    <Badge variant="outline" className="text-xs font-normal">
                      <span className="flex items-center gap-1">{getTypeIcon(item.evidenceType)} {item.evidenceType}</span>
                    </Badge>
                    <Badge variant="secondary" className="text-xs">{item.kloeCode}</Badge>
                  </div>
                </div>
                <div className="col-span-2 hidden md:flex items-center text-sm text-muted-foreground gap-2">
                  {getTypeIcon(item.evidenceType)}<span>{item.evidenceType}</span>
                </div>
                <div className="col-span-2 hidden md:block">
                  <Link href={`/kloes/${item.kloeId}`}>
                    <Badge variant="secondary" className="font-mono hover:bg-secondary/80 cursor-pointer">{item.kloeCode}</Badge>
                  </Link>
                </div>
                <div className="col-span-2 hidden md:block text-sm text-muted-foreground">
                  {format(new Date(item.createdAt), "MMM d, yyyy")}
                </div>
                <div className="col-span-1 flex justify-end">
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button variant="ghost" size="icon" className="h-8 w-8">
                        <MoreHorizontal className="h-4 w-4" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuLabel>Actions</DropdownMenuLabel>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem asChild>
                        <Link href={`/kloes/${item.kloeId}`} className="cursor-pointer w-full flex items-center">
                          <ExternalLink className="mr-2 h-4 w-4" /> Go to KLOE
                        </Link>
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        className="text-destructive focus:text-destructive cursor-pointer"
                        onClick={() => handleDelete(item.id)}
                      >
                        Delete Evidence
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : (
        <EmptyState
          icon={Files}
          title="No evidence yet"
          description={search ? "No evidence documents match your search." : "Click \"Add Evidence\" above to record your first piece of evidence."}
        />
      )}
    </div>
  );
}
