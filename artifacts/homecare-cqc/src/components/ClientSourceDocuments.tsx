import { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  useListClientSourceDocuments, getListClientSourceDocumentsQueryKey,
  uploadClientSourceDocument, downloadClientSourceDocument, deleteClientSourceDocument, retryClientSourceDocumentScan,
} from "@workspace/api-client-react";
import type { ClientSourceDocument } from "@workspace/api-client-react";
import { Download, FileLock2, RotateCw, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { AlertDialog, AlertDialogContent, AlertDialogHeader, AlertDialogTitle, AlertDialogDescription, AlertDialogFooter, AlertDialogCancel } from "@/components/ui/alert-dialog";
import { errorMessage, formatTimestamp } from "@/lib/client-profile";

export function ClientSourceDocuments({ clientId }: { clientId: string }) {
  const qc = useQueryClient();
  const list = useListClientSourceDocuments(clientId, { query: {
    queryKey: getListClientSourceDocumentsQueryKey(clientId),
    staleTime: 0,
    refetchInterval: (query) => query.state.data?.some((doc) => doc.scanInProgress) ? 4000 : false,
    refetchOnWindowFocus: "always",
  } });
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [retryingId, setRetryingId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [removing, setRemoving] = useState<ClientSourceDocument | null>(null);
  async function refresh() {
    await qc.invalidateQueries({ queryKey: getListClientSourceDocumentsQueryKey(clientId) });
  }
  async function upload() {
    if (!file) return;
    setError("");
    if (!/\.pdf$/i.test(file.name) || file.type !== "application/pdf" || !file.size || file.size > 10 * 1024 * 1024) {
      setError("Choose a PDF between 1 byte and 10 MB."); return;
    }
    setBusy(true);
    try {
      await uploadClientSourceDocument(clientId, { file });
      setFile(null);
      if (input.current) input.current.value = "";
      await refresh();
    } catch (e) { setError(errorMessage(e, "Upload failed. Please try again.")); }
    finally { setBusy(false); }
  }
  async function download(doc: ClientSourceDocument) {
    if (doc.scanStatus !== "clean") return;
    setBusy(true); setError("");
    try {
      const blob = await downloadClientSourceDocument(clientId, doc.id);
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url; link.download = doc.fileName;
      document.body.appendChild(link); link.click(); link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30_000);
    } catch (e) { setError(errorMessage(e, "Download failed. Please try again.")); }
    finally { setBusy(false); }
  }
  async function retryScan(doc: ClientSourceDocument) {
    if (!doc.scanRetryAvailable || doc.scanInProgress) return;
    if (doc.scanStatus !== "pending" && doc.scanStatus !== "error" && !(doc.scanStatus === "clean" && doc.extractionError)) return;
    setBusy(true); setRetryingId(doc.id); setError("");
    try {
      await retryClientSourceDocumentScan(clientId, doc.id);
      await refresh();
    } catch (e) { setError(errorMessage(e, "Scan could not be restarted. Please try again.")); }
    finally { setBusy(false); setRetryingId(null); }
  }
  async function remove() {
    if (!removing) return;
    setBusy(true); setError("");
    try {
      await deleteClientSourceDocument(clientId, removing.id);
      setRemoving(null); await refresh();
    } catch (e) { setError(errorMessage(e, "Removal failed. Please try again.")); }
    finally { setBusy(false); }
  }
  return (
    <section className="rounded-xl border bg-card p-4 shadow-sm" aria-labelledby="source-documents-title">
      <h2 id="source-documents-title" className="flex items-center gap-2 font-semibold"><FileLock2 className="h-4 w-4 text-primary" /> Original source documents</h2>
      <p className="mt-2 text-xs text-muted-foreground">Private, manager-only originals for this client. New uploads are checked for malware before downloads or AI analysis. Uploading alone does not change the care summary or send documents to AI; if this client's automatic draft consent is enabled above, clean text-based PDFs can be analysed to prepare private suggestions for manager approval. Specify this client's record before uploading: names inside a document are not used to assign it. Care plans describe intended care, while logs describe recorded care; both may be out of date.</p>
      <div className="mt-4 space-y-2">
        <Label htmlFor="source-pdf">Attach original PDF (maximum 10 MB)</Label>
        <Input ref={input} id="source-pdf" type="file" accept=".pdf,application/pdf" disabled={busy} onChange={(e) => { setFile(e.target.files?.[0] ?? null); setError(""); }} data-testid="input-source-document" />
        <Button size="sm" disabled={busy || !file} onClick={upload} data-testid="button-upload-source-document">{busy ? "Please wait…" : "Upload original"}</Button>
      </div>
      {error && <p className="mt-3 text-sm text-destructive" role="alert">{error}</p>}
      {list.isLoading ? <p className="mt-4 text-sm text-muted-foreground">Loading documents…</p>
        : list.isError ? <div className="mt-4 text-sm" role="alert">Documents could not be loaded. <Button variant="link" onClick={() => list.refetch()}>Retry</Button></div>
        : !list.data?.length ? <p className="mt-4 text-sm text-muted-foreground">No original files attached. A source filename in the record is not a stored file.</p>
        : <ul className="mt-4 divide-y">
          {list.data.map((doc) => <li key={doc.id} className="py-3" data-testid="source-document">
            <p className="break-all text-sm font-medium">{doc.fileName}</p>
            <p className="mt-1 text-xs text-muted-foreground">{Math.max(1, Math.ceil(doc.fileSize / 1024)).toLocaleString()} KB · Uploaded {formatTimestamp(doc.uploadedAt)}</p>
            <p className="mt-1 text-xs" data-testid={`status-source-document-${doc.id}`} role="status">
              {doc.scanStatus === "pending" ? doc.scanInProgress
                ? "Malware scan running. This may take several minutes. Do not restart it. Downloads are unavailable until a clean result is verified."
                : doc.scanRetryAvailable ? "Previous scan was interrupted. A manager can explicitly retry; the document remains quarantined."
                : "Waiting for verified scan status. Refresh before retrying; the document remains quarantined."
                : doc.scanStatus === "rejected" ? "Malware detected. This document was rejected and cannot be downloaded."
                : doc.scanStatus === "error" ? "Malware scan failed or was interrupted. The document remains quarantined; retry the scan."
                : doc.extractionError ? `Scan clean, but text extraction failed: ${doc.extractionError}. Retry the scan and extraction before AI comparison.`
                : `Scan clean${doc.scannedAt ? ` · ${formatTimestamp(doc.scannedAt)}` : ""}. Ready to download and compare.`}
            </p>
            <div className="mt-2 flex gap-2">
              {doc.scanStatus === "clean" && <Button size="sm" variant="outline" disabled={busy} onClick={() => download(doc)} aria-label={`Download ${doc.fileName}`} data-testid={`button-download-source-document-${doc.id}`}><Download className="mr-1 h-3.5 w-3.5" /> Download</Button>}
               {(doc.scanStatus === "error" || doc.scanStatus === "pending" || (doc.scanStatus === "clean" && !!doc.extractionError)) && <Button size="sm" variant="outline" disabled={busy || doc.scanInProgress || !doc.scanRetryAvailable} onClick={() => retryScan(doc)} aria-label={`Retry scan for ${doc.fileName}`} data-testid={`button-retry-source-document-scan-${doc.id}`}><RotateCw className="mr-1 h-3.5 w-3.5" /> {retryingId === doc.id ? "Retrying…" : "Retry scan and extraction"}</Button>}
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => { setError(""); setRemoving(doc); }} aria-label={`Remove ${doc.fileName}`}><Trash2 className="h-3.5 w-3.5" /></Button>
            </div>
          </li>)}
        </ul>}
      <AlertDialog open={!!removing} onOpenChange={(open) => { if (!open && !busy) setRemoving(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove this original document?</AlertDialogTitle>
            <AlertDialogDescription>This permanently removes {removing?.fileName}. The editable care summary and source filename metadata are unchanged. This cannot be undone.</AlertDialogDescription>
          </AlertDialogHeader>
          {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
          <AlertDialogFooter><AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel><Button variant="destructive" disabled={busy} onClick={remove}>{busy ? "Removing…" : "Remove original"}</Button></AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}