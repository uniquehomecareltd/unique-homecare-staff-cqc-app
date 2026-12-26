import { useState } from "react";
import type { PersonnelItem, PersonnelCommandPhase } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useHr, useHrCommand, catLabel, toDateInput, ErrorLine, NativeSelect } from "./core";

export function ItemEditorDialog({ item, personId, onClose, defaults, onSaved }: {
  item?: PersonnelItem; personId: number; onClose: () => void;
  defaults?: { title: string; category: string; phase: PersonnelCommandPhase };
  onSaved?: (item: PersonnelItem) => void;
}) {
  const { ws } = useHr();
  const cmd = useHrCommand();
  const [f, setF] = useState({
    title: item?.title ?? defaults?.title ?? "", category: item?.category ?? defaults?.category ?? ws.categories[0] ?? "other", phase: (item?.phase ?? defaults?.phase ?? "recruitment") as PersonnelCommandPhase,
    instructions: item?.instructions ?? "", policyVersion: item?.policyVersion ?? "", expiryDate: toDateInput(item?.expiryDate),
    retentionUntil: toDateInput(item?.retentionUntil), retentionReason: item?.retentionReason ?? "",
  });
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((p) => ({ ...p, [k]: v }));
  const dbs = f.category === "dbs";

  async function save() {
    const body = { title: f.title.trim(), category: f.category, phase: f.phase, instructions: f.instructions, policyVersion: f.policyVersion.trim(),
      expiryDate: f.expiryDate || null, retentionUntil: f.retentionUntil || null, retentionReason: f.retentionReason.trim() };
    const r = item ? await cmd.exec({ action: "edit_item", id: item.id, revision: item.revision, ...body }) : await cmd.exec({ action: "create_item", personId, ...body });
    if (r) {
      const saved = r.workspace.items.find(i => item ? i.id === item.id :
        i.personId === personId && i.title === body.title && !ws.items.some(previous => previous.id === i.id));
      if (saved) onSaved?.(saved);
      onClose();
    }
  }

  return <Dialog open onOpenChange={(o) => !o && !cmd.busy && onClose()}>
    <DialogContent className="max-w-lg max-h-[90dvh] overflow-y-auto">
      <DialogHeader><DialogTitle>{item ? "Edit checklist item" : "Add checklist item"}</DialogTitle>
        <DialogDescription>Applicants only see recruitment items. Staff see both.</DialogDescription></DialogHeader>
      <div className="grid gap-3">
        <div className="space-y-1.5"><Label htmlFor="it-title">Title</Label><Input id="it-title" maxLength={200} value={f.title} onChange={(e) => set("title", e.target.value)} data-testid="input-item-title" /></div>
        <div className="grid sm:grid-cols-2 gap-3">
          <div className="space-y-1.5"><Label htmlFor="it-cat">Category</Label>
            <NativeSelect id="it-cat" value={f.category} onChange={(e) => set("category", e.target.value)} data-testid="select-item-category">
              {ws.categories.map((c) => <option key={c} value={c}>{catLabel(c)}</option>)}</NativeSelect></div>
          <div className="space-y-1.5"><Label htmlFor="it-phase">Phase</Label>
            <NativeSelect id="it-phase" value={f.phase} onChange={(e) => set("phase", e.target.value as PersonnelCommandPhase)} data-testid="select-item-phase">
              <option value="recruitment">Recruitment</option><option value="employment">Employment</option></NativeSelect></div>
        </div>
        <div className="space-y-1.5"><Label htmlFor="it-ins">Instructions</Label><Textarea id="it-ins" rows={3} maxLength={12000} value={f.instructions} onChange={(e) => set("instructions", e.target.value)} data-testid="input-item-instructions" /></div>
        <div className="grid sm:grid-cols-2 gap-3">
          <div className="space-y-1.5"><Label htmlFor="it-pv">Policy version to acknowledge</Label><Input id="it-pv" maxLength={100} placeholder="Leave blank if none" value={f.policyVersion} onChange={(e) => set("policyVersion", e.target.value)} data-testid="input-item-policy-version" /></div>
          <div className="space-y-1.5"><Label htmlFor="it-exp">Expiry date</Label><Input id="it-exp" type="date" value={f.expiryDate} onChange={(e) => set("expiryDate", e.target.value)} data-testid="input-item-expiry" /></div>
          <div className="space-y-1.5"><Label htmlFor="it-ret">Retain until</Label><Input id="it-ret" type="date" value={f.retentionUntil} onChange={(e) => set("retentionUntil", e.target.value)} data-testid="input-item-retention" /></div>
        </div>
        <div className="space-y-1.5"><Label htmlFor="it-rr">Retention reason{dbs ? " (required before any DBS certificate upload)" : ""}</Label>
          <Textarea id="it-rr" rows={2} maxLength={2000} value={f.retentionReason} onChange={(e) => set("retentionReason", e.target.value)} data-testid="input-item-retention-reason" /></div>
        {dbs && <p className="text-xs text-muted-foreground">DBS guidance generally discourages keeping certificate copies. Record certificate number, date and outcome check instead unless you have a documented reason.</p>}
        <ErrorLine error={cmd.error} />
      </div>
      <DialogFooter><Button variant="outline" onClick={onClose} disabled={cmd.busy}>Cancel</Button>
        <Button disabled={!f.title.trim() || cmd.busy} onClick={() => void save()} data-testid="button-save-item-editor">{cmd.busy ? "Saving…" : item ? "Save changes" : "Add item"}</Button></DialogFooter>
    </DialogContent>
  </Dialog>;
}
