import { useState } from "react";
import type { PersonnelPerson } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Documents } from "./ItemCard";
import { ItemEditorDialog } from "./ItemEditorDialog";
import { useHr, NativeSelect, catLabel } from "./core";
import { ManagerSigningPanel } from "./PersonnelSigning";

export function PersonnelDocuments({ person }: { person: PersonnelPerson }) {
  const { ws } = useHr();
  const items = ws.items.filter(i => i.personId === person.id);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [creating, setCreating] = useState(false);
  const closed = ["archived", "withdrawn", "rejected"].includes(person.stage);
  const active = items.filter(i => !i.archived);
  const selected = active.find(i => i.id === selectedId) ?? active.find(i => i.category === "appraisal") ?? active[0];
  const withDocuments = items.filter(i => i.documents.length > 0 && i.id !== selected?.id);
  return <section className="rounded-lg border bg-card p-5 space-y-5">
    <header className="space-y-2">
      <h3 className="font-semibold">Upload reviews and supporting documents</h3>
      <p className="text-sm text-muted-foreground">Attach files to {person.name}'s personnel record. Managers and this person can access them; other staff cannot. Do not upload confidential referee replies or private manager notes here.</p>
      <p className="text-xs text-muted-foreground">PDF, PNG or JPEG, up to 10 MB per file. Export Word documents as PDF first. Files must pass the safety scan before they can be downloaded. Uploading is not manager verification.</p>
    </header>
    {!closed && <Button variant="outline" onClick={() => setCreating(true)} data-testid="button-new-review-document">New review / document record</Button>}
    {closed && <p className="text-sm text-muted-foreground">This personnel file is closed. Existing documents are retained; new uploads are disabled.</p>}
    {selected ? <div className="space-y-3">
      <Label htmlFor={`document-record-${person.id}`}>Attach documents to</Label>
      <NativeSelect id={`document-record-${person.id}`} value={selected.id} onChange={e => setSelectedId(Number(e.target.value))}>
        {active.map(i => <option key={i.id} value={i.id}>{i.title} · {catLabel(i.category)}</option>)}
      </NativeSelect>
      <Documents key={selected.id} item={selected} canUpload={!closed} />
      {!selected.documents.length && <p className="text-xs text-muted-foreground">No documents attached to this record yet.</p>}
    </div> : <p className="text-sm text-muted-foreground">Create a document record to choose where the file belongs.</p>}
    {withDocuments.length > 0 && <div className="space-y-4">
      <h4 className="font-medium text-sm">Other attached documents</h4>
      {withDocuments.map(i => <div key={i.id} className="space-y-2 border-t pt-3">
        <p className="text-sm font-medium">{i.title}{i.archived ? " · Archived record" : ""}</p>
        <Documents item={i} canUpload={false} />
      </div>)}
    </div>}
    {person.userId && person.stage === "employee" && <ManagerSigningPanel person={person} items={items} />}
    {creating && <ItemEditorDialog personId={person.id} defaults={{
      title: "Staff review", category: "appraisal", phase: person.userId ? "employment" : "recruitment",
    }} onSaved={i => setSelectedId(i.id)} onClose={() => setCreating(false)} />}
  </section>;
}
