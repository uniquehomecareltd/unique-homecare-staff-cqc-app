import { useEffect, useState } from "react";
import { useListAudits, getListAuditsQueryKey, useCreateAudit, getAudit, type Audit } from "@workspace/api-client-react";
import { AuditDetail } from "./AuditDetail";
import { AuditDrafts } from "@/components/AuditDrafts";
import { useAuth } from "@workspace/replit-auth-web";
import { EmptyState } from "@/components/shared/EmptyState";
import { RatingBadge } from "@/components/shared/RatingBadge";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ClipboardList, Plus, Search, Calendar, User, FileText, Download, FileDown } from "lucide-react";
import { downloadInspectorPackPdf, getInspectorPackCsvUrl } from "@/lib/inspector-exports-pdf";
import { format } from "date-fns";
import { useToast } from "@/hooks/use-toast";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { NarrativeAssist } from "@/components/NarrativeAssist";
import { zodResolver } from "@hookform/resolvers/zod";
import * as z from "zod";
import { CQC_RATINGS } from "@/lib/utils";

const formSchema = z.object({
  title: z.string().min(1, "Title is required"),
  auditDate: z.string().min(1, "Date is required"),
  overallRating: z.string().optional(),
  conductedBy: z.string().optional(),
  notes: z.string().optional(),
  inspectionType: z.enum(["internal", "mock", "official"]),
});

export default function AuditLog() {
  const { user } = useAuth();
  if (user?.role !== "admin") return <p role="alert">Audit Log is available to managers only.</p>;
  return <ManagerAuditLog />;
}

function ManagerAuditLog() {
  const [search, setSearch] = useState("");
  const [showArchived, setShowArchived] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<Audit | null>(null);
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const { data: activeAudits, isLoading: activeLoading, error: activeError } = useListAudits({
    query: { queryKey: getListAuditsQueryKey(), enabled: !showArchived }
  });
  const { data: auditsWithArchived, isLoading: archivedLoading, error: archivedError } = useQuery<Array<Audit & { archived?: boolean }>>({
    queryKey: ["audits-with-archived"],
    enabled: showArchived,
    queryFn: async () => {
      const res = await fetch(`${import.meta.env.BASE_URL}api/audits?includeArchived=true`, { credentials: "include" });
      if (!res.ok) throw new Error("Failed to load audits");
      return res.json();
    },
  });
  const audits: Array<Audit & { archived?: boolean }> | undefined = showArchived ? auditsWithArchived : activeAudits;
  const isLoading = showArchived ? archivedLoading : activeLoading;
  const loadError = showArchived ? archivedError : activeError;
  useEffect(() => {
    const ref = Number(new URLSearchParams(window.location.search).get("inspection"));
    if (ref && audits && !selected) {
      const match = audits.find(a => a.id === ref);
      if (match) setSelected(match);
    }
  }, [audits, selected]);

  const createAudit = useCreateAudit();

  const form = useForm<z.infer<typeof formSchema>>({
    resolver: zodResolver(formSchema),
    defaultValues: {
      title: "",
      auditDate: format(new Date(), "yyyy-MM-dd"),
      overallRating: "",
      conductedBy: "",
      notes: "",
      inspectionType: "internal",
    },
  });

  const onSubmit = (values: z.infer<typeof formSchema>) => {
    createAudit.mutate({ data: values }, {
      onSuccess: (created) => {
        queryClient.invalidateQueries({ queryKey: getListAuditsQueryKey() });
        toast({ title: "Audit created" });
        setOpen(false);
        form.reset();
        setSelected(created);
      },
      onError: () => {
        toast({ title: "Failed to create audit", variant: "destructive" });
      }
    });
  };

  const filteredAudits = audits?.filter(item => 
    item.title.toLowerCase().includes(search.toLowerCase()) || 
    (item.conductedBy && item.conductedBy.toLowerCase().includes(search.toLowerCase()))
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Audit Log</h1>
          <p className="text-muted-foreground mt-2">Inspection findings, supporting reports and tracked improvement actions. Monthly client audits are kept separately.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={exportingPdf}
            onClick={async () => {
              setExportingPdf(true);
              try {
                await downloadInspectorPackPdf();
                toast({ title: "Inspector Evidence Pack PDF downloaded" });
              } catch (err) {
                toast({ title: "PDF export failed", description: (err as Error).message, variant: "destructive" });
              } finally {
                setExportingPdf(false);
              }
            }}
          >
            <FileDown className="w-4 h-4 mr-1.5" />
            {exportingPdf ? "Preparing PDF..." : "Inspector Pack (PDF)"}
          </Button>
          <Button variant="outline" size="sm" asChild>
            <a href={getInspectorPackCsvUrl()} download>
              <Download className="w-4 h-4 mr-1.5" />
              Inspector Pack (CSV)
            </a>
          </Button>
          <Dialog open={open} onOpenChange={setOpen}>
          <DialogTrigger asChild>
            <Button>
              <Plus className="w-4 h-4 mr-2" />
              New Audit Record
            </Button>
          </DialogTrigger>
          <DialogContent className="sm:max-w-[500px]">
            <DialogHeader>
              <DialogTitle>Add Audit Record</DialogTitle>
              <DialogDescription>
                Record a mock inspection or official CQC audit.
              </DialogDescription>
            </DialogHeader>
            <Form {...form}>
              <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4 pt-4">
                <FormField
                  control={form.control}
                  name="title"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Audit Title</FormLabel>
                      <FormControl>
                        <Input placeholder="e.g. Q1 Internal Mock Inspection" {...field} />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                
                <div className="grid grid-cols-2 gap-4">
                  <FormField control={form.control} name="inspectionType" render={({ field }) => (
                    <FormItem><FormLabel>Inspection type</FormLabel>
                      <select className="w-full rounded-md border bg-background p-2" value={field.value}
                        onChange={field.onChange}>
                        <option value="internal">Internal</option>
                        <option value="mock">Mock CQC inspection</option>
                        <option value="official">Official CQC inspection</option>
                      </select><FormMessage /></FormItem>
                  )} />
                  <FormField
                    control={form.control}
                    name="auditDate"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>Date</FormLabel>
                        <FormControl>
                          <Input type="date" {...field} />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                  <FormField
                    control={form.control}
                    name="overallRating"
                    render={({ field }) => (
                      <FormItem>
                      <FormLabel>Recorded inspection judgement</FormLabel>
                        <Select onValueChange={field.onChange} defaultValue={field.value}>
                          <FormControl>
                            <SelectTrigger>
                              <SelectValue placeholder="Select rating..." />
                            </SelectTrigger>
                          </FormControl>
                          <SelectContent>
                            {CQC_RATINGS.map(r => (
                              <SelectItem key={r} value={r}>{r}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                </div>
                
                <FormField
                  control={form.control}
                  name="conductedBy"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Conducted By</FormLabel>
                      <FormControl>
                        <Input placeholder="e.g. Jane Smith (External Consultant)" {...field} />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                
                <FormField
                  control={form.control}
                  name="notes"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Key Findings / Summary</FormLabel>
                      <FormControl>
                        <textarea 
                          className="flex min-h-[100px] w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm shadow-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
                          placeholder="Brief summary of the audit outcomes..."
                          {...field}
                        />
                      </FormControl>
                      <NarrativeAssist label="Key Findings / Summary" value={field.value ?? ""} onApply={text => form.setValue("notes", text, { shouldDirty: true })} disabled={createAudit.isPending} />
                      <FormMessage />
                    </FormItem>
                  )}
                />
                
                <DialogFooter>
                  <Button type="button" variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
                  <Button type="submit" disabled={createAudit.isPending}>
                    {createAudit.isPending ? "Saving..." : "Save Audit"}
                  </Button>
                </DialogFooter>
              </form>
            </Form>
          </DialogContent>
        </Dialog>
        </div>
      </div>

      <AuditDrafts onOpenAudit={id => {
        const record = audits?.find(a => a.id === id);
        if (record) setSelected(record);
        else void getAudit(id).then(setSelected).catch((e: Error) =>
          toast({ title: "Could not open saved review", description: e.message, variant: "destructive" }));
      }} />
      <div className="flex flex-wrap gap-4 items-center justify-between bg-card p-4 rounded-lg border shadow-sm">
        <div className="relative flex-1 w-full max-w-md">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input 
            placeholder="Search audits..." 
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-9 w-full bg-background"
          />
        </div>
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

      {loadError && <p role="alert" className="text-sm text-destructive">
        Unable to load inspections: {(loadError as Error).message}</p>}
      {isLoading ? (
        <div className="space-y-4">
          {[1, 2, 3].map(i => <Skeleton key={i} className="h-32 w-full" />)}
        </div>
      ) : filteredAudits && filteredAudits.length > 0 ? (
        <div className="grid gap-4 md:grid-cols-2">
          {filteredAudits.map((audit) => (
            <div key={audit.id} className="bg-card border rounded-lg p-5 shadow-sm flex flex-col h-full">
              <div className="flex justify-between items-start mb-4 gap-4">
                <div className="flex items-center gap-2 flex-wrap">
                  <h3 className="font-semibold text-lg line-clamp-2">{audit.title}</h3>
                  {audit.archived && (
                    <span className="inline-flex items-center rounded-md bg-slate-200 px-2 py-0.5 text-xs font-medium text-slate-800">
                      Archived
                    </span>
                  )}
                </div>
                {audit.recordKind !== "ai_evidence_review" && <RatingBadge rating={audit.overallRating} variant="solid" className="shrink-0" />}
              </div>
              <p className="text-xs text-muted-foreground mb-3">{audit.recordKind === "ai_evidence_review" ? "AI evidence review · suggestions, not an inspection or rating" : audit.inspectionType === "official" ? "Official CQC inspection" :
                audit.inspectionType === "mock" ? "Mock inspection · not an official CQC rating" :
                audit.inspectionType === "internal" ? "Internal inspection · not an official CQC rating" :
                "Legacy record · inspection type unclassified"}</p>
              
              <div className="space-y-2 text-sm text-muted-foreground mb-4 flex-1">
                <div className="flex items-center gap-2">
                  <Calendar className="w-4 h-4 shrink-0" />
                  {audit.recordKind === "ai_evidence_review" && audit.provenance ?
                    `Review completed ${format(new Date(audit.provenance.reviewedAt), "do MMMM yyyy, HH:mm")}` :
                    audit.auditDate ? format(new Date(audit.auditDate), "do MMMM yyyy") : "No inspection date recorded"}
                </div>
                {audit.conductedBy && (
                  <div className="flex items-center gap-2">
                    <User className="w-4 h-4 shrink-0" />
                    {audit.conductedBy}
                  </div>
                )}
              </div>
              
              {audit.notes && (
                <div className="bg-muted/50 p-3 rounded-md border border-border/50 text-sm flex gap-3 items-start mt-auto">
                  <FileText className="w-4 h-4 text-muted-foreground shrink-0 mt-0.5" />
                  <p className="line-clamp-3 text-foreground/80">{audit.notes}</p>
                </div>
              )}
              <Button variant="outline" className="mt-3" onClick={() => setSelected(audit)}>
                {audit.recordKind === "ai_evidence_review" ? "Open evidence review and follow-up" : "Open inspection and findings"}</Button>
            </div>
          ))}
        </div>
      ) : (
        <EmptyState 
          icon={ClipboardList}
          title="No audits found"
          description={search ? "No audits match your search." : "No audits have been recorded yet. Click 'New Audit Record' to add one."}
        />
      )}
      {selected && <AuditDetail key={selected.id} audit={selected} onClose={() => {
        setSelected(null);
        if (window.location.search) window.history.replaceState(null, "", "/audits");
      }} />}
    </div>
  );
}
