import type { PersonnelWorkspace } from "@workspace/api-client-react";
import { useHr, HrStatus } from "./core";
import { ItemCard } from "./ItemCard";
import { ApplicationForm } from "./ApplicationForm";
import { Link } from "wouter";
import { HeartPulse } from "lucide-react";
import { StaffSigningRequests } from "./PersonnelSigning";

export function SelfView({ ws }: { ws: PersonnelWorkspace }) {
  const { mode, meId } = useHr();
  const person = mode === "applicant" ? ws.people[0] : ws.people.find((p) => p.userId === meId) ?? ws.people[0];
  if (!person) return <div className="rounded-lg border bg-card p-8 text-center space-y-1">
    <p className="font-medium">No personnel file yet</p>
    <p className="text-sm text-muted-foreground">Your manager hasn't set up your file. Nothing needs doing right now.</p>
  </div>;
  const items = ws.items.filter((i) => i.personId === person.id && !i.archived && (mode !== "applicant" || i.phase === "recruitment"));
  const phases = (mode === "applicant" ? ["recruitment"] : ["employment", "recruitment"]) as ("recruitment" | "employment")[];
  const drafts = items.filter((i) => !!i.formDraft).length;
  const outstanding = items.filter((i) => ["missing", "requested", "draft", "expired"].includes(i.status)).length;
  const vehicleCategories = ["vehicle_details", "vehicle_insurance", "vehicle_mot"];
  const vehicleItems = items.filter((i) => vehicleCategories.includes(i.category));

  return <div className="space-y-6">
    <div className="flex flex-wrap items-center gap-3 text-sm">
      <span className="text-muted-foreground">Stage</span><HrStatus status={person.stage} testId="status-self-stage" />
      <span className="text-muted-foreground" data-testid="text-outstanding">{outstanding} item{outstanding === 1 ? "" : "s"} need your attention</span>
      {drafts > 0 && <span className="rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-xs text-amber-900" data-testid="text-draft-count">{drafts} private draft{drafts === 1 ? "" : "s"} not yet submitted</span>}
    </div>
    {mode === "staff" && <Link href="/staff-portal" className="flex items-center gap-3 rounded-lg border bg-card p-4 hover:bg-muted/40" data-testid="link-health-questionnaire">
      <HeartPulse className="w-5 h-5 text-primary shrink-0" />
      <span className="text-sm"><span className="block font-medium">Health questionnaire</span><span className="block text-muted-foreground">Kept separately from HR paperwork. Open any questionnaire your manager has sent from the staff portal.</span></span>
    </Link>}
    {mode === "staff" && <StaffSigningRequests />}
    {vehicleItems.length > 0 && <section className="space-y-3" aria-labelledby="vehicle-records" data-testid="section-vehicle-records">
      <h2 id="vehicle-records" className="font-semibold">Car details, insurance and MOT</h2>
      <p className="text-sm text-muted-foreground">Complete your car details and upload your certificates below (PDF, PNG or JPEG, up to 10 MB). Files are safety-scanned before download. Only you and managers can access these records. If you do not drive for work, say so in the forms; your manager can mark the checks not applicable. Submitted dates need manager verification.</p>
      {vehicleItems.map((i) => <ItemCard key={i.id} item={i} isOwner />)}
    </section>}
    <ApplicationForm person={person} />
    {phases.map((ph) => {
      const list = items.filter((i) => i.phase === ph && !vehicleCategories.includes(i.category));
      return <section key={ph} className="space-y-3" aria-labelledby={`ph-${ph}`}>
        <h2 id={`ph-${ph}`} className="font-semibold">{ph === "recruitment" ? "Recruitment checks" : "Employment records"}</h2>
        {list.length ? list.map((i) => <ItemCard key={i.id} item={i} isOwner />) : <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">Nothing here yet.</p>}
      </section>;
    })}
  </div>;
}
