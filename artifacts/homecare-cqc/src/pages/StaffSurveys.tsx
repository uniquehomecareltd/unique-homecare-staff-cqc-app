import { useState } from "react";
import { useLocation } from "wouter";
import {
  useListStaffSurveys,
  useCreateStaffSurvey,
  useDeleteStaffSurvey,
  getListStaffSurveysQueryKey,
} from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { StaffMemberPicker } from "@/components/shared/StaffMemberPicker";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { Progress } from "@/components/ui/progress";
import { Users, Plus, ArrowRight, Trash2, CheckCircle2, Clock, Copy } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { copyToClipboard } from "@/lib/utils";

const SURVEY_TYPE_LABELS: Record<string, string> = {
  supervision: "Supervision",
  appraisal: "Annual Appraisal",
  return_to_work: "Return to Work",
  wellbeing: "Wellbeing Survey",
  management: "Management Review",
};

export default function StaffSurveys() {
  const [, setLocation] = useLocation();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [showCreate, setShowCreate] = useState(false);
  const [shareSurvey, setShareSurvey] = useState<{ id: number; staffName: string; surveyType: string; token: string } | null>(null);
  const [form, setForm] = useState({ staffName: "", staffRole: "", supervisorName: "", surveyType: "supervision" });

  const { data: surveys, isLoading } = useListStaffSurveys();
  const createSurvey = useCreateStaffSurvey();
  const deleteSurvey = useDeleteStaffSurvey();

  const handleCreate = () => {
    if (!form.staffName.trim()) return;
    createSurvey.mutate({ data: form }, {
      onSuccess: (newS) => {
        void queryClient.invalidateQueries({ queryKey: getListStaffSurveysQueryKey() });
        setShowCreate(false);
        setForm({ staffName: "", staffRole: "", supervisorName: "", surveyType: "supervision" });
        if (!newS.token) {
          toast({
            title: "Survey created, but the completion link is unavailable",
            description: "Open the survey and try again, or create a new survey.",
            variant: "destructive",
          });
          setLocation(`/staff-surveys/${newS.id}`);
          return;
        }
        setShareSurvey({ id: newS.id, staffName: newS.staffName, surveyType: newS.surveyType, token: newS.token });
      },
      onError: () => toast({ title: "Failed to create survey", variant: "destructive" }),
    });
  };

  const handleDelete = (id: number, e: React.MouseEvent) => {
    e.stopPropagation();
    if (!confirm("Delete this staff development survey?")) return;
    deleteSurvey.mutate({ id }, {
      onSuccess: () => {
        queryClient.invalidateQueries({ queryKey: getListStaffSurveysQueryKey() });
        toast({ title: "Survey deleted" });
      },
    });
  };

  const getSurveyUrl = (token: string) =>
    new URL(
      `${import.meta.env.BASE_URL.replace(/\/?$/, "/")}staff-survey-respond/${token}`,
      window.location.origin,
    ).toString();

  const copyLink = async (token: string | undefined, surveyType: string) => {
    if (!token) {
      toast({
        title: "Completion link unavailable",
        description: "Please refresh the page or create a new survey.",
        variant: "destructive",
      });
      return;
    }
    try {
      await copyToClipboard(getSurveyUrl(token));
      toast({ title: `${SURVEY_TYPE_LABELS[surveyType] ?? "Survey"} link copied`, description: "Paste it into an email, text message, or chat for the staff member." });
    } catch {
      toast({
        title: "Could not copy the completion link",
        description: "Please select and copy the link manually.",
        variant: "destructive",
      });
    }
  };

  const completedCount = surveys?.filter(s => s.status === "complete").length ?? 0;
  const draftCount = surveys?.filter(s => s.status === "draft").length ?? 0;

  return (
    <div className="space-y-8 pb-10">
      <div className="flex items-start justify-between">
        <div>
          <h1 className="text-2xl md:text-3xl font-bold tracking-tight mb-2">Staff Development</h1>
          <p className="text-muted-foreground">Holistic supervision and appraisal forms aligned to CQC domains.</p>
        </div>
        <Button onClick={() => setShowCreate(true)}>
          <Plus className="w-4 h-4 mr-2" /> New Survey
        </Button>
      </div>

      <div className="grid grid-cols-3 gap-4">
        <Card>
          <CardContent className="p-4 text-center">
            <p className="text-3xl font-bold">{surveys?.length ?? 0}</p>
            <p className="text-sm text-muted-foreground mt-1">Total Surveys</p>
          </CardContent>
        </Card>
        <Card className="bg-emerald-50/50 border-emerald-200">
          <CardContent className="p-4 text-center">
            <p className="text-3xl font-bold text-emerald-600">{completedCount}</p>
            <p className="text-sm text-emerald-700 mt-1">Completed</p>
          </CardContent>
        </Card>
        <Card className="bg-amber-50/50 border-amber-200">
          <CardContent className="p-4 text-center">
            <p className="text-3xl font-bold text-amber-600">{draftCount}</p>
            <p className="text-sm text-amber-700 mt-1">In Draft</p>
          </CardContent>
        </Card>
      </div>

      {isLoading ? (
        <div className="space-y-3">
          {[1, 2, 3].map(i => <Skeleton key={i} className="h-24 w-full" />)}
        </div>
      ) : !surveys?.length ? (
        <div className="flex flex-col items-center justify-center py-20 text-center">
          <Users className="w-12 h-12 text-muted-foreground/30 mb-4" />
          <h3 className="text-lg font-medium mb-2">No staff surveys yet</h3>
          <p className="text-muted-foreground text-sm mb-6 max-w-sm">Create a holistic staff development survey to support supervision, appraisal or return to work — aligned to CQC standards.</p>
          <Button onClick={() => setShowCreate(true)}><Plus className="w-4 h-4 mr-2" /> Create First Survey</Button>
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {surveys.map(s => {
            const pct = (s.totalQuestions ?? 0) > 0 ? Math.round(((s.answeredCount ?? 0) / (s.totalQuestions ?? 1)) * 100) : 0;
            return (
              <Card key={s.id} className="cursor-pointer hover:shadow-md transition-shadow" onClick={() => setLocation(`/staff-surveys/${s.id}`)}>
                <CardHeader className="pb-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <CardTitle className="text-base">{s.staffName}</CardTitle>
                      {s.staffRole && <p className="text-sm text-muted-foreground mt-0.5">{s.staffRole}</p>}
                    </div>
                    <div className="flex items-center gap-2">
                      <Badge variant="outline" className="text-xs">
                        {SURVEY_TYPE_LABELS[s.surveyType] ?? s.surveyType}
                      </Badge>
                      {s.status === "complete" ? (
                        <Badge className="bg-emerald-100 text-emerald-800 border-0 text-xs">
                          <CheckCircle2 className="w-3 h-3 mr-1" /> Complete
                        </Badge>
                      ) : (
                        <Badge variant="outline" className="text-amber-700 bg-amber-50 border-amber-200 text-xs">
                          <Clock className="w-3 h-3 mr-1" /> Draft
                        </Badge>
                      )}
                    </div>
                  </div>
                </CardHeader>
                <CardContent className="pt-0 space-y-3">
                  {s.supervisorName && (
                    <p className="text-xs text-muted-foreground">Supervisor: {s.supervisorName}</p>
                  )}
                  <div className="space-y-1">
                    <div className="flex justify-between text-xs text-muted-foreground">
                      <span>{s.answeredCount ?? 0} of {s.totalQuestions ?? 0} questions answered</span>
                      <span>{pct}%</span>
                    </div>
                    <Progress value={pct} className="h-1.5" />
                  </div>
                  <div className="flex justify-between items-center pt-1">
                    <p className="text-xs text-muted-foreground">{new Date(s.updatedAt).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}</p>
                    <div className="flex gap-2">
                      <Button variant="ghost" size="sm" className="text-destructive hover:text-destructive h-7 w-7 p-0" onClick={(e) => handleDelete(s.id, e)}>
                        <Trash2 className="w-3.5 h-3.5" />
                      </Button>
                      {s.status !== "complete" && (
                        <Button
                          variant="outline"
                          size="sm"
                          className="h-7 text-xs gap-1"
                          onClick={(e) => {
                            e.stopPropagation();
                            void copyLink(s.token, s.surveyType);
                          }}
                        >
                          <Copy className="w-3 h-3" /> Copy completion link
                        </Button>
                      )}
                      <Button
                        variant="outline"
                        size="sm"
                        className="h-7 text-xs gap-1"
                        onClick={(e) => {
                          e.stopPropagation();
                          setLocation(`/staff-surveys/${s.id}`);
                        }}
                      >
                        Open <ArrowRight className="w-3 h-3" />
                      </Button>
                    </div>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      <Dialog open={showCreate} onOpenChange={setShowCreate}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>New Staff Development Survey</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="space-y-2">
              <Label>Staff Member Name <span className="text-destructive">*</span></Label>
              <Input placeholder="e.g. Sarah Johnson" value={form.staffName} onChange={e => setForm(f => ({ ...f, staffName: e.target.value }))} />
            </div>
            <div className="space-y-2">
              <Label>Job Role</Label>
              <Input placeholder="e.g. Care Worker, Senior Carer" value={form.staffRole} onChange={e => setForm(f => ({ ...f, staffRole: e.target.value }))} />
            </div>
            <div className="space-y-2">
              <Label>Supervisor / Assessor Name</Label>
              <StaffMemberPicker
                value={form.supervisorName}
                onChange={(val) => setForm(f => ({ ...f, supervisorName: val }))}
                allowUnassigned
                unassignedLabel="Not specified"
                allowOther
                placeholder="Select supervisor or assessor"
                otherPlaceholder="Enter supervisor or assessor name"
              />
            </div>
            <div className="space-y-2">
              <Label>Survey Type</Label>
              <Select value={form.surveyType} onValueChange={val => setForm(f => ({ ...f, surveyType: val }))}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="supervision">Supervision</SelectItem>
                  <SelectItem value="appraisal">Annual Appraisal</SelectItem>
                  <SelectItem value="return_to_work">Return to Work</SelectItem>

                  <SelectItem value="wellbeing">Wellbeing Survey</SelectItem>
                  <SelectItem value="management">Management Review</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowCreate(false)}>Cancel</Button>
            <Button onClick={handleCreate} disabled={!form.staffName.trim() || createSurvey.isPending}>
              Create Survey
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!shareSurvey} onOpenChange={(open) => !open && setShareSurvey(null)}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Survey ready to send</DialogTitle>
          </DialogHeader>
          {shareSurvey && (
            <div className="space-y-4 py-2">
              <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-4">
                <p className="font-medium text-emerald-950">
                  {SURVEY_TYPE_LABELS[shareSurvey.surveyType] ?? "Staff survey"} for {shareSurvey.staffName}
                </p>
                <p className="mt-1 text-sm text-emerald-800">
                  Copy this private link and send it to the staff member so they can complete their survey without signing in.
                </p>
              </div>
              <div className="space-y-2">
                <Label htmlFor="staff-survey-completion-link">Completion link</Label>
                <div className="flex gap-2">
                  <Input
                    id="staff-survey-completion-link"
                    readOnly
                    value={getSurveyUrl(shareSurvey.token)}
                    onFocus={(event) => event.currentTarget.select()}
                    aria-label="Staff survey completion link"
                  />
                  <Button type="button" onClick={() => void copyLink(shareSurvey.token, shareSurvey.surveyType)}>
                    <Copy className="mr-2 h-4 w-4" /> Copy
                  </Button>
                </div>
              </div>
              <p className="text-xs text-muted-foreground">
                You can paste the link into an email, text message, or chat. Anyone with this link can view and complete this survey.
              </p>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setShareSurvey(null)}>Done</Button>
            {shareSurvey && (
              <Button
                onClick={() => {
                  const survey = shareSurvey;
                  setShareSurvey(null);
                  setLocation(`/staff-surveys/${survey.id}`);
                }}
              >
                Open survey <ArrowRight className="ml-2 h-4 w-4" />
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
