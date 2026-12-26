import { useRef, useState } from "react";
import {
  requestSafeguardingUpload, scanSafeguardingDocument, downloadSafeguardingDocument, removeSafeguardingDocument,
  SafeguardingUploadInputContentType, type SafeguardingDocument,
} from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { Download, FileText, ShieldAlert, Trash2, Upload } from "lucide-react";
import { errorMessage } from "@/components/staff-portal/shared";
import { fmt } from "./labels";

const ALLOWED = Object.values(SafeguardingUploadInputContentType) as string[];
type Phase = "idle" | "requesting" | "uploading" | "scanning" | "clean" | "quarantined" | "error";
const PHASE_TEXT: Record<Phase, string> = {
  idle: "", requesting: "Preparing secure upload…", uploading: "Uploading file…", scanning: "Checking file for malware…",
  clean: "File is clean and attached.", quarantined: "File failed the safety scan and cannot be opened. Upload a different copy.", error: "",
};

/** Upload, and for managers list/download/remove, private safeguarding documents. */
export function SafeguardingFiles({ incidentId, documents, canUpload, manager, onChanged }: {
  incidentId: number; documents?: SafeguardingDocument[]; canUpload: boolean; manager: boolean; onChanged: () => void;
}) {
  const { toast } = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const [phase, setPhase] = useState<Phase>("idle");
  const [msg, setMsg] = useState("");
  const busy = phase === "requesting" || phase === "uploading" || phase === "scanning";

  async function upload(file: File) {
    setMsg("");
    if (!ALLOWED.includes(file.type)) { setPhase("error"); setMsg("Only PDF, PNG or JPEG files are accepted. Save Word documents as PDF first."); return; }
    if (file.size > 10485760) { setPhase("error"); setMsg("Files must be 10 MB or smaller."); return; }
    try {
      setPhase("requesting");
      const up = await requestSafeguardingUpload({ incidentId, fileName: file.name.slice(0, 200), contentType: file.type as SafeguardingUploadInputContentType, size: file.size });
      setPhase("uploading");
      const put = await fetch(up.uploadUrl, { method: "PUT", body: file, headers: { "Content-Type": file.type } });
      if (!put.ok) throw new Error("upload");
      setPhase("scanning");
      const doc = await scanSafeguardingDocument(up.id);
      setPhase(doc.status === "clean" ? "clean" : doc.status === "error" ? "error" : "quarantined");
      if (doc.status === "error") setMsg("The safety check could not finish. A manager can retry it from the record.");
    } catch (e) {
      setPhase("error"); setMsg(errorMessage(e, "Upload did not complete. Try again."));
    } finally {
      if (fileRef.current) fileRef.current.value = "";
      onChanged();
    }
  }

  async function rescan(d: SafeguardingDocument) {
    try { setPhase("scanning"); const doc = await scanSafeguardingDocument(d.id); setPhase(doc.status === "clean" ? "clean" : doc.status === "error" ? "error" : "quarantined"); }
    catch (e) { setPhase("error"); setMsg(errorMessage(e, "Scan could not run. Try again shortly.")); }
    finally { onChanged(); }
  }
  async function download(d: SafeguardingDocument) {
    try {
      const blob = await downloadSafeguardingDocument(d.id, { responseType: "blob" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a"); a.href = url; a.download = d.fileName; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
    } catch (e) { toast({ title: "Download failed", description: errorMessage(e, "Try again."), variant: "destructive" }); }
  }
  async function remove(d: SafeguardingDocument) {
    if (!window.confirm(`Permanently remove “${d.fileName}”? This is recorded in the incident history.`)) return;
    try { await removeSafeguardingDocument(d.id); toast({ title: "Document removed" }); }
    catch (e) { toast({ title: "Could not remove document", description: errorMessage(e, "Try again."), variant: "destructive" }); }
    finally { onChanged(); }
  }

  return <div className="space-y-2">
    {manager && (documents?.length
      ? <ul className="divide-y rounded-md border">
        {documents.map((d) => <li key={d.id} className="flex flex-wrap items-center gap-2 p-2.5 text-sm" data-testid={`row-sg-document-${d.id}`}>
          <FileText className="w-4 h-4 text-muted-foreground" />
          <span className="flex-1 min-w-0 truncate">{d.fileName}</span>
          <span className="text-xs text-muted-foreground">{(d.size / 1024).toFixed(0)} KB · {d.uploadedByName} · {fmt(d.createdAt)}</span>
          {d.status === "clean"
            ? <Button size="sm" variant="ghost" onClick={() => void download(d)} data-testid={`button-sg-download-${d.id}`}><Download className="w-4 h-4" /><span className="sr-only">Download</span></Button>
            : ["pending", "scanning", "error"].includes(d.status)
              ? <Button size="sm" variant="ghost" disabled={busy} onClick={() => void rescan(d)}>Check again</Button>
              : d.status === "removal_pending" ? <span className="text-xs text-muted-foreground">Removal not finished</span>
              : <span className="flex items-center gap-1 text-xs text-rose-700"><ShieldAlert className="w-4 h-4" />Quarantined</span>}
          <Button size="sm" variant="ghost" className="text-destructive" onClick={() => void remove(d)} data-testid={`button-sg-remove-${d.id}`}><Trash2 className="w-4 h-4" /><span className="sr-only">Remove</span></Button>
        </li>)}
      </ul>
      : <p className="text-sm text-muted-foreground">No documents attached yet.</p>)}
    {canUpload && <div className="flex flex-wrap items-center gap-2">
      <input ref={fileRef} type="file" accept={ALLOWED.join(",")} className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) void upload(f); }} data-testid={`input-sg-file-${incidentId}`} />
      <Button size="sm" variant="outline" disabled={busy} onClick={() => fileRef.current?.click()} data-testid={`button-sg-upload-${incidentId}`}><Upload className="w-4 h-4 mr-1" />Attach document</Button>
      <span className="text-xs text-muted-foreground">PDF, PNG or JPEG, up to 10 MB</span>
    </div>}
    {phase !== "idle" && <p role="status" className={phase === "quarantined" || phase === "error" ? "text-xs text-destructive" : "text-xs text-muted-foreground"}>{msg || PHASE_TEXT[phase]}</p>}
  </div>;
}
