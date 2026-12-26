import { useState } from "react";
import {
  useListFamilySurveys,
  useCreateFamilySurvey,
  useDeleteFamilySurvey,
  getListFamilySurveysQueryKey,
} from "@workspace/api-client-react";
import type { FamilySurvey } from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { Heart, Plus, Copy, Trash2, CheckCircle2, Clock, Star } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { cn, copyToClipboard } from "@/lib/utils";

const RATING_LABELS = ["", "Poor", "Below average", "Average", "Good", "Excellent"];

function StarDisplay({ value }: { value: number | null | undefined }) {
  if (!value) return <span className="text-muted-foreground text-xs">—</span>;
  return (
    <div className="flex items-center gap-1.5">
      <div className="flex gap-0.5">
        {[1, 2, 3, 4, 5].map(i => (
          <Star key={i} className={cn("w-3.5 h-3.5", i <= value ? "fill-amber-400 text-amber-400" : "text-muted-foreground/20")} />
        ))}
      </div>
      <span className="text-xs text-muted-foreground">{RATING_LABELS[value]}</span>
    </div>
  );
}

const RESULT_SECTIONS = [
  { label: "Punctuality & Reliability", ratingKey: "punctualityRating", notesKey: "punctualityNotes" },
  { label: "Kindness & Compassion", ratingKey: "kindnessRating", notesKey: "kindnessNotes" },
  { label: "Professionalism", ratingKey: "professionalismRating", notesKey: "professionalismNotes" },
  { label: "Communication", ratingKey: "communicationRating", notesKey: "communicationNotes" },
  { label: "Quality of Care", ratingKey: "careQualityRating", notesKey: "careQualityNotes" },
  { label: "Dignity & Respect", ratingKey: "respectedRating", notesKey: "respectedNotes" },
] as const;

type Survey = FamilySurvey;

function avgRating(s: Survey) {
  const vals = [s.punctualityRating, s.kindnessRating, s.professionalismRating, s.communicationRating, s.careQualityRating, s.respectedRating]
    .filter((v): v is number => v != null);
  if (!vals.length) return null;
  return (vals.reduce((a, b) => a + b, 0) / vals.length).toFixed(1);
}

export default function FamilySurveys() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [showCreate, setShowCreate] = useState(false);
  const [showDetail, setShowDetail] = useState<number | null>(() => {
    const raw = new URLSearchParams(window.location.search).get("record");
    const id = Number(raw);
    return raw && Number.isSafeInteger(id) && id > 0 ? id : null;
  });
  const [newName, setNewName] = useState("");

  const { data: surveys, isLoading } = useListFamilySurveys();
  const createSurvey = useCreateFamilySurvey();
  const deleteSurvey = useDeleteFamilySurvey();

  const getSurveyUrl = (token: string) => `${window.location.origin}/family-respond/${token}`;

  const copyLink = (token: string) => {
    void copyToClipboard(getSurveyUrl(token));
    toast({ title: "Link copied to clipboard" });
  };

  const handleCreate = () => {
    if (!newName.trim()) return;
    createSurvey.mutate({ data: { serviceUserName: newName.trim() } }, {
      onSuccess: () => {
        setNewName("");
        setShowCreate(false);
        queryClient.invalidateQueries({ queryKey: getListFamilySurveysQueryKey() });
        toast({ title: "Survey created — share the link with the family" });
      },
      onError: () => toast({ title: "Failed to create survey", variant: "destructive" }),
    });
  };

  const handleDelete = (id: number) => {
    if (!confirm("Delete this family feedback survey?")) return;
    deleteSurvey.mutate({ id }, {
      onSuccess: () => {
        queryClient.invalidateQueries({ queryKey: getListFamilySurveysQueryKey() });
        toast({ title: "Survey deleted" });
      },
    });
  };

  const selectedSurvey = surveys?.find(s => s.id === showDetail);
  const submittedCount = surveys?.filter(s => s.status === "submitted").length ?? 0;
  const pendingCount = surveys?.filter(s => s.status === "pending").length ?? 0;

  return (
    <div className="space-y-8 pb-10">
      <div className="flex items-start justify-between">
        <div>
          <h1 className="text-2xl md:text-3xl font-bold tracking-tight mb-2">Family Feedback</h1>
          <p className="text-muted-foreground">Send families a link to rate and review their experience of care.</p>
        </div>
        <Button onClick={() => setShowCreate(true)}>
          <Plus className="w-4 h-4 mr-2" /> New Survey
        </Button>
      </div>

      <div className="grid grid-cols-3 gap-4">
        <Card><CardContent className="p-4 text-center">
          <p className="text-3xl font-bold">{surveys?.length ?? 0}</p>
          <p className="text-sm text-muted-foreground mt-1">Sent</p>
        </CardContent></Card>
        <Card className="bg-emerald-50/50 border-emerald-200"><CardContent className="p-4 text-center">
          <p className="text-3xl font-bold text-emerald-600">{submittedCount}</p>
          <p className="text-sm text-emerald-700 mt-1">Responses</p>
        </CardContent></Card>
        <Card className="bg-amber-50/50 border-amber-200"><CardContent className="p-4 text-center">
          <p className="text-3xl font-bold text-amber-600">{pendingCount}</p>
          <p className="text-sm text-amber-700 mt-1">Awaiting</p>
        </CardContent></Card>
      </div>

      {isLoading ? (
        <div className="space-y-3">{[1, 2, 3].map(i => <Skeleton key={i} className="h-28 w-full" />)}</div>
      ) : !surveys?.length ? (
        <div className="flex flex-col items-center justify-center py-20 text-center">
          <Heart className="w-12 h-12 text-muted-foreground/30 mb-4" />
          <h3 className="text-lg font-medium mb-2">No family surveys yet</h3>
          <p className="text-muted-foreground text-sm mb-6 max-w-sm">Create a survey for a service user's family, then share the unique link. They answer 6 questions with pre-populated answers and can add detailed notes for each area.</p>
          <Button onClick={() => setShowCreate(true)}><Plus className="w-4 h-4 mr-2" /> Create First Survey</Button>
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {surveys.map(s => {
            const avg = avgRating(s);
            return (
              <Card key={s.id} className={cn("border", s.status === "submitted" ? "border-emerald-200" : "")}>
                <CardHeader className="pb-2">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <CardTitle className="text-base">{s.serviceUserName}</CardTitle>
                      {s.respondentName && (
                        <p className="text-sm text-muted-foreground mt-0.5">
                          {s.respondentName}{s.respondentRelationship ? ` (${s.respondentRelationship})` : ""}
                        </p>
                      )}
                    </div>
                    {s.status === "submitted" ? (
                      <Badge className="bg-emerald-100 text-emerald-800 border-0 shrink-0">
                        <CheckCircle2 className="w-3 h-3 mr-1" /> Submitted
                      </Badge>
                    ) : (
                      <Badge variant="outline" className="text-amber-700 bg-amber-50 border-amber-200 shrink-0">
                        <Clock className="w-3 h-3 mr-1" /> Pending
                      </Badge>
                    )}
                  </div>
                </CardHeader>
                <CardContent className="space-y-3">
                  {s.status === "submitted" && avg ? (
                    <div className="flex items-center gap-2">
                      <div className="flex gap-0.5">
                        {[1, 2, 3, 4, 5].map(i => (
                          <Star key={i} className={cn("w-4 h-4", i <= Math.round(Number(avg)) ? "fill-amber-400 text-amber-400" : "text-muted-foreground/20")} />
                        ))}
                      </div>
                      <span className="text-sm font-semibold">{avg} / 5</span>
                      <span className="text-xs text-muted-foreground">avg across 6 areas</span>
                    </div>
                  ) : s.status === "submitted" ? (
                    <div className="text-xs text-muted-foreground">No ratings submitted</div>
                  ) : (
                    <div className="bg-muted/40 rounded-md p-2.5 text-xs text-muted-foreground">Awaiting family response</div>
                  )}
                  <div className="flex items-center justify-between gap-2 pt-1">
                    <p className="text-xs text-muted-foreground">{new Date(s.createdAt).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}</p>
                    <div className="flex gap-2">
                      <Button variant="ghost" size="sm" className="text-destructive hover:text-destructive h-7 w-7 p-0" onClick={() => handleDelete(s.id)}>
                        <Trash2 className="w-3.5 h-3.5" />
                      </Button>
                      {s.status === "submitted" ? (
                        <Button variant="outline" size="sm" className="h-7 text-xs" onClick={() => setShowDetail(s.id)}>View Results</Button>
                      ) : (
                        <Button variant="outline" size="sm" className="h-7 text-xs gap-1" onClick={() => copyLink(s.token)}>
                          <Copy className="w-3 h-3" /> Copy Link
                        </Button>
                      )}
                    </div>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      {/* Create dialog */}
      <Dialog open={showCreate} onOpenChange={setShowCreate}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader><DialogTitle>New Family Feedback Survey</DialogTitle></DialogHeader>
          <div className="space-y-4 py-2">
            <div className="space-y-2">
              <Label>Service User Name <span className="text-destructive">*</span></Label>
              <Input
                placeholder="e.g. Margaret Thompson"
                value={newName}
                onChange={e => setNewName(e.target.value)}
                onKeyDown={e => e.key === "Enter" && handleCreate()}
              />
              <p className="text-xs text-muted-foreground">A unique link will be generated. The family will answer 6 questions with pre-populated answers and can add comments per area.</p>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowCreate(false)}>Cancel</Button>
            <Button onClick={handleCreate} disabled={!newName.trim() || createSurvey.isPending}>Create & Get Link</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Results dialog */}
      <Dialog open={!!showDetail} onOpenChange={() => setShowDetail(null)}>
        <DialogContent className="sm:max-w-lg max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Family Feedback — {selectedSurvey?.serviceUserName}</DialogTitle>
          </DialogHeader>
          {selectedSurvey && (
            <div className="space-y-4 py-2">
              {selectedSurvey.respondentName && (
                <p className="text-sm text-muted-foreground">
                  Completed by: <span className="font-medium text-foreground">{selectedSurvey.respondentName}</span>
                  {selectedSurvey.respondentRelationship ? ` (${selectedSurvey.respondentRelationship})` : ""}
                </p>
              )}

              {/* Overall */}
              {selectedSurvey.overallRating && (
                <div className="bg-amber-50 border border-amber-200 rounded-lg p-3">
                  <p className="text-xs text-amber-700 font-medium mb-1.5">Overall Experience</p>
                  <div className="flex items-center gap-2">
                    <div className="flex gap-0.5">
                      {[1, 2, 3, 4, 5].map(i => (
                        <Star key={i} className={cn("w-5 h-5", i <= (selectedSurvey.overallRating ?? 0) ? "fill-amber-400 text-amber-400" : "text-amber-200")} />
                      ))}
                    </div>
                    <span className="font-semibold text-sm">{RATING_LABELS[selectedSurvey.overallRating]}</span>
                  </div>
                </div>
              )}

              {/* Per-area ratings + notes */}
              <div className="space-y-2">
                {RESULT_SECTIONS.map(section => {
                  const rk = section.ratingKey as keyof FamilySurvey;
                  const nk = section.notesKey as keyof FamilySurvey;
                  const rating = selectedSurvey[rk] as number | null | undefined;
                  const notes = selectedSurvey[nk] as string | null | undefined;
                  if (!rating && !notes) return null;
                  return (
                    <div key={section.label} className="rounded-lg border bg-muted/30 p-3 space-y-1.5">
                      <p className="text-xs font-semibold text-muted-foreground">{section.label}</p>
                      {rating && <StarDisplay value={rating} />}
                      {notes && <p className="text-sm text-foreground leading-relaxed">{notes}</p>}
                    </div>
                  );
                })}
              </div>

              {selectedSurvey.wouldRecommend && (
                <div className="bg-muted/40 rounded-lg p-3">
                  <p className="text-xs text-muted-foreground mb-1">Would recommend us?</p>
                  <p className="text-sm font-medium">{selectedSurvey.wouldRecommend}</p>
                </div>
              )}

              {selectedSurvey.additionalComments && (
                <div className="bg-muted/40 rounded-lg p-3">
                  <p className="text-xs text-muted-foreground mb-1">Additional comments</p>
                  <p className="text-sm leading-relaxed">{selectedSurvey.additionalComments}</p>
                </div>
              )}

              {selectedSurvey.submittedAt && (
                <p className="text-xs text-muted-foreground">
                  Submitted: {new Date(selectedSurvey.submittedAt).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })}
                </p>
              )}
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowDetail(null)}>Close</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
