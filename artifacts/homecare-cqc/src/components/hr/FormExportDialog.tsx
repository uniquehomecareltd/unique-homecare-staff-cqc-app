import { useState } from "react";
import { exportPersonnelForms, type PersonnelItem, type PersonnelPerson } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { errorMessage, errorStatus } from "@/components/staff-portal/shared";
import { createPersonnelFormsPdf, personnelFormsPdfFilename } from "@/lib/personnel-forms-pdf";
import { useHr, ErrorLine, HrStatus, fmtDate } from "./core";

/**
 * Manager download of explicitly selected submitted online forms. Nothing is preselected;
 * private drafts, references, uploads and health questionnaires are never included.
 */
export function FormExportDialog({ person, items, onClose }: { person: PersonnelPerson; items: PersonnelItem[]; onClose: () => void }) {
  const { requestOpts, refresh } = useHr();
  const { toast } = useToast();
  const submitted = items.filter((i) => (i.formSubmissions ?? []).length > 0);
  const [selected, setSelected] = useState<number[]>([]);
  const [allCopies, setAllCopies] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const toggle = (id: number, on: boolean) => setSelected((s) => on ? [...s, id] : s.filter((x) => x !== id));

  async function download() {
    setBusy(true); setError("");
    try {
      const data = await exportPersonnelForms({ personId: person.id, itemIds: selected, includeEarlierCopies: allCopies }, requestOpts);
      createPersonnelFormsPdf(data).save(personnelFormsPdfFilename(data));
      toast({ title: "Download ready", description: "Store the file securely and delete it when the review is finished." });
      refresh();
      onClose();
    } catch (e) {
      const s = errorStatus(e);
      setError(s === 403 ? "Only managers can download submitted paperwork." : errorMessage(e, "Could not prepare the download. Try again."));
    } finally { setBusy(false); }
  }

  return <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
    <DialogContent className="max-h-[90vh] overflow-y-auto">
      <DialogHeader><DialogTitle>Download submitted forms</DialogTitle>
        <DialogDescription>Choose which of {person.name}'s submitted online forms to include in a PDF. Unsent drafts, references, uploaded files and health questionnaires are never included. The download is recorded in this person's history.</DialogDescription></DialogHeader>
      {submitted.length === 0 ? <p className="text-sm text-muted-foreground" data-testid="text-no-submitted-forms">No online forms have been submitted for this person yet.</p> : <>
        <div className="flex gap-2 text-xs">
          <Button type="button" size="sm" variant="ghost" onClick={() => setSelected(submitted.map((i) => i.id))} data-testid="button-export-select-all">Select all</Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => setSelected([])} data-testid="button-export-select-none">Clear</Button>
        </div>
        <ul className="space-y-2">
          {submitted.map((i) => { const subs = i.formSubmissions ?? []; const last = subs[subs.length - 1];
            return <li key={i.id}><label className="flex items-start gap-3 rounded-md border p-3 text-sm cursor-pointer">
              <Checkbox checked={selected.includes(i.id)} onCheckedChange={(v) => toggle(i.id, v === true)} data-testid={`checkbox-export-item-${i.id}`} />
              <span className="flex-1 space-y-1">
                <span className="flex flex-wrap items-center gap-2"><span className="font-medium">{i.title}</span><HrStatus status={i.status} />{i.archived && <span className="text-xs text-muted-foreground">archived</span>}</span>
                <span className="block text-xs text-muted-foreground">Latest submitted {last?.submittedAt ? new Date(last.submittedAt).toLocaleString("en-GB") : fmtDate(null)} · form version {last?.template.version}{subs.length > 1 ? ` · ${subs.length} copies` : ""}</span>
              </span>
            </label></li>; })}
        </ul>
        <label className="flex items-start gap-2 text-sm"><Checkbox checked={allCopies} onCheckedChange={(v) => setAllCopies(v === true)} data-testid="checkbox-export-all-copies" />
          <span>Include earlier submitted copies <span className="block text-xs text-muted-foreground">Otherwise only the latest submitted copy of each form is included.</span></span></label>
      </>}
      <ErrorLine error={error} />
      <DialogFooter>
        <Button variant="outline" onClick={onClose} disabled={busy}>Cancel</Button>
        <Button onClick={() => void download()} disabled={busy || selected.length === 0} data-testid="button-confirm-export-forms">
          {busy ? "Preparing…" : `Download ${selected.length || ""} form${selected.length === 1 ? "" : "s"}`.replace("  ", " ")}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
