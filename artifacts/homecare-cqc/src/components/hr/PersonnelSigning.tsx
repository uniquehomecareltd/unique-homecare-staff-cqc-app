import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  assignPersonnelSigningRequest, countersignPersonnelDocument, downloadPersonnelSigningReceipt,
  downloadPersonnelSigningSource, getListPersonnelSigningRequestsQueryKey, listPersonnelSigningRequests,
  signPersonnelDocument, useListPersonnelSigningRequests, withdrawPersonnelSigningRequest,
  type PersonnelItem, type PersonnelPerson, type PersonnelSigningRequest,
} from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect, useHr } from "./core";
import { errorMessage } from "@/components/staff-portal/shared";
import { CheckCircle2, Download, FileSignature, FileText, ShieldCheck } from "lucide-react";

const STATUS: Record<PersonnelSigningRequest["status"], string> = {
  awaiting_staff: "Awaiting staff signature",
  awaiting_manager: "Awaiting manager countersignature",
  completed: "Completed",
  withdrawn: "Withdrawn",
};
const formatTime = (value: string) => new Date(value).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" }) + " UTC";

function useSigningRequests(personId?: number) {
  const { requestOpts } = useHr();
  const params = personId ? { personId } : undefined;
  const queryKey = getListPersonnelSigningRequestsQueryKey(params);
  const query = useListPersonnelSigningRequests(params, {
    query: { queryKey, staleTime: 5000, refetchOnMount: "always" },
    request: requestOpts,
  });
  return { ...query, params, queryKey, requestOpts };
}

async function saveBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

export function ManagerSigningPanel({ person, items }: { person: PersonnelPerson; items: PersonnelItem[] }) {
  const { requestOpts } = useHr();
  const client = useQueryClient();
  const { data, isLoading, isError, refetch, queryKey } = useSigningRequests(person.id);
  const [documentId, setDocumentId] = useState("");
  const [mode, setMode] = useState<"acknowledgement" | "agreement">("acknowledgement");
  const [requireCountersign, setRequireCountersign] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const cleanPdfs = items.flatMap((item) => item.documents
    .filter((doc) => doc.status === "clean" && doc.contentType === "application/pdf")
    .map((doc) => ({ item, doc })));
  const selected = cleanPdfs.find(({ doc }) => doc.id === documentId);
  useEffect(() => {
    if (!documentId && cleanPdfs.length) setDocumentId(cleanPdfs[0].doc.id);
    if (documentId && !cleanPdfs.some(({ doc }) => doc.id === documentId)) setDocumentId(cleanPdfs[0]?.doc.id ?? "");
  }, [documentId, cleanPdfs.map(({ doc }) => doc.id).join("|")]);

  async function assign() {
    if (!selected) return;
    setBusy(true); setError("");
    try {
      await assignPersonnelSigningRequest({
        personId: person.id, documentId: selected.doc.id, mode,
        requireManagerCountersign: requireCountersign,
      }, requestOpts);
      await client.invalidateQueries({ queryKey });
    } catch (e) { setError(errorMessage(e, "The signing request could not be assigned.")); }
    finally { setBusy(false); }
  }

  return <section className="space-y-4 rounded-lg border bg-card p-4" data-testid={`section-signing-manager-${person.id}`}>
    <header className="space-y-1">
      <h4 className="flex items-center gap-2 font-semibold"><FileSignature className="h-4 w-4 text-primary" />Private document signing</h4>
      <p className="text-xs text-muted-foreground">Assign a clean PDF version explicitly. Signing records acknowledgement or agreement only; it does not verify an employment check.</p>
    </header>
    {cleanPdfs.length === 0
      ? <p className="text-sm text-muted-foreground">There are no clean PDF uploads to assign. Upload and scan a PDF first.</p>
      : <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor={`sign-doc-${person.id}`}>Clean PDF version</Label>
          <NativeSelect id={`sign-doc-${person.id}`} value={documentId} onChange={(e) => setDocumentId(e.target.value)} data-testid="select-signing-document">
            {cleanPdfs.map(({ item, doc }) => <option key={doc.id} value={doc.id}>
              {doc.fileName} · {item.title} · uploaded {new Date(doc.createdAt).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "medium" })} · {(doc.size / 1024).toFixed(0)} KB
            </option>)}
          </NativeSelect>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`sign-mode-${person.id}`}>Staff member will</Label>
          <NativeSelect id={`sign-mode-${person.id}`} value={mode} onChange={(e) => setMode(e.target.value as typeof mode)}>
            <option value="acknowledgement">Acknowledge receipt and reading</option>
            <option value="agreement">Agree to follow the document</option>
          </NativeSelect>
        </div>
        <label className="flex items-start gap-2 text-sm sm:col-span-2">
          <Checkbox checked={requireCountersign} onCheckedChange={(v) => setRequireCountersign(v === true)} data-testid="checkbox-signing-countersign" />
          <span>Require a different authorised manager to countersign after the staff member</span>
        </label>
        <div className="sm:col-span-2">
          <Button size="sm" disabled={!selected || busy} onClick={() => void assign()} data-testid="button-assign-signing">
            {busy ? "Assigning…" : "Assign signing request"}
          </Button>
        </div>
      </div>}
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    {isLoading && <p className="text-sm text-muted-foreground">Loading signing requests…</p>}
    {isError && <p role="alert" className="text-sm text-destructive">Signing requests could not be loaded. <button className="underline" onClick={() => void refetch()}>Try again</button></p>}
    {data?.map((request) => <SigningCard key={request.id} request={request} managerView onChanged={() => client.invalidateQueries({ queryKey })} />)}
  </section>;
}

export function StaffSigningRequests() {
  const { data, isLoading, isError, refetch, queryKey } = useSigningRequests();
  const client = useQueryClient();
  if (isLoading) return <section className="rounded-lg border p-4 text-sm text-muted-foreground">Loading document signing requests…</section>;
  if (isError) return <section className="rounded-lg border p-4 text-sm text-destructive">Signing requests could not be loaded. <button className="underline" onClick={() => void refetch()}>Try again</button></section>;
  if (!data?.length) return null;
  return <section className="space-y-3" aria-labelledby="staff-signing-title" data-testid="section-staff-signing">
    <h2 id="staff-signing-title" className="font-semibold">Documents to read and sign</h2>
    {data.map((request) => <SigningCard key={request.id} request={request} onChanged={() => client.invalidateQueries({ queryKey })} />)}
  </section>;
}

function SigningCard({ request, managerView = false, onChanged }: {
  request: PersonnelSigningRequest; managerView?: boolean; onChanged: () => void;
}) {
  const { requestOpts } = useHr();
  const [typedName, setTypedName] = useState("");
  const [affirm, setAffirm] = useState(false);
  const [managerName, setManagerName] = useState("");
  const [managerAffirm, setManagerAffirm] = useState(false);
  const [withdrawReason, setWithdrawReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [previewUrl, setPreviewUrl] = useState("");
  const [previewError, setPreviewError] = useState("");

  useEffect(() => () => { if (previewUrl) URL.revokeObjectURL(previewUrl); }, [previewUrl]);
  async function showPdf(download: boolean) {
    setPreviewError("");
    try {
      const blob = await downloadPersonnelSigningSource(request.id, { ...requestOpts, responseType: "blob" });
      if (download) await saveBlob(blob, request.documentFileName);
      else setPreviewUrl(URL.createObjectURL(blob));
    } catch (e) { setPreviewError(errorMessage(e, "This PDF version is no longer available.")); }
  }
  async function doAction(action: "sign" | "countersign" | "withdraw") {
    setBusy(true); setError("");
    try {
      if (action === "sign") await signPersonnelDocument(request.id, { revision: request.revision, typedName: typedName.trim(), affirmConsent: true }, requestOpts);
      if (action === "countersign") await countersignPersonnelDocument(request.id, { revision: request.revision, typedName: managerName.trim(), affirmConsent: true }, requestOpts);
      if (action === "withdraw") await withdrawPersonnelSigningRequest(request.id, { revision: request.revision, reason: withdrawReason.trim() }, requestOpts);
      setPreviewUrl(""); onChanged();
    } catch (e) { setError(errorMessage(e, "The signing change could not be saved. Reload and check the request status.")); }
    finally { setBusy(false); }
  }
  async function receipt() {
    try { await saveBlob(await downloadPersonnelSigningReceipt(request.id, { ...requestOpts, responseType: "blob" }), `signing-receipt-${request.id}.pdf`); }
    catch (e) { setError(errorMessage(e, "The receipt could not be downloaded.")); }
  }
  const staffEvent = request.events.find((e) => e.action === "staff_signed");
  const managerEvent = request.events.find((e) => e.action === "manager_countersigned");

  return <article className="space-y-3 rounded-md border bg-background p-4" data-testid={`card-signing-request-${request.id}`}>
    <div className="flex flex-wrap items-start justify-between gap-2">
      <div className="min-w-0">
        <p className="font-medium">{request.documentFileName}</p>
      <p className="text-xs text-muted-foreground">{request.mode === "agreement" ? "Agreement" : "Acknowledgement"} · {request.documentSize.toLocaleString()} bytes · generation {request.documentGeneration} · assigned by {request.assignedByName} on {formatTime(request.assignedAt)}</p>
      </div>
      <span className="rounded-full border px-2.5 py-0.5 text-xs font-medium" data-testid={`status-signing-${request.id}`}>{STATUS[request.status]}</span>
    </div>
    <p className="break-all text-xs text-muted-foreground">SHA-256: {request.documentSha256}</p>
    <div className="flex flex-wrap gap-2">
      <Button size="sm" variant="outline" onClick={() => void showPdf(false)} data-testid={`button-view-signing-source-${request.id}`}><FileText className="mr-1 h-4 w-4" />View exact PDF</Button>
      <Button size="sm" variant="outline" onClick={() => void showPdf(true)} data-testid={`button-download-signing-source-${request.id}`}><Download className="mr-1 h-4 w-4" />Download PDF</Button>
      {request.status === "completed" && <Button size="sm" variant="outline" onClick={() => void receipt()} data-testid={`button-download-signing-receipt-${request.id}`}><ShieldCheck className="mr-1 h-4 w-4" />Download receipt</Button>}
    </div>
    {previewUrl && <div className="overflow-hidden rounded border"><iframe title={`Preview of ${request.documentFileName}`} src={previewUrl} className="h-[520px] w-full" /></div>}
    {previewError && <p role="alert" className="text-sm text-destructive">{previewError}</p>}
    <div className="space-y-2 rounded bg-muted/30 p-3">
      <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Exact consent wording</p>
      <p className="text-sm">{request.consentText}</p>
    </div>
    {staffEvent && <EventLine label="Staff signature" event={staffEvent} />}
    {managerEvent && <EventLine label="Manager countersignature" event={managerEvent} />}
    {!staffEvent && !managerView && request.status === "awaiting_staff" && <div className="space-y-3 border-t pt-3">
      <div className="space-y-1.5 sm:max-w-sm"><Label htmlFor={`sign-name-${request.id}`}>Type your full name</Label>
        <Input id={`sign-name-${request.id}`} autoComplete="name" maxLength={200} value={typedName} onChange={(e) => setTypedName(e.target.value)} data-testid={`input-sign-name-${request.id}`} /></div>
      <label className="flex items-start gap-2 text-sm">
        <Checkbox checked={affirm} onCheckedChange={(v) => setAffirm(v === true)} data-testid={`checkbox-sign-affirm-${request.id}`} />
        <span>I have reviewed the PDF and the exact wording above. I intend my typed name to record this {request.mode === "agreement" ? "agreement" : "acknowledgement"}.</span>
      </label>
      <Button size="sm" disabled={!typedName.trim() || !affirm || busy} onClick={() => void doAction("sign")} data-testid={`button-sign-document-${request.id}`}>
        {busy ? "Recording…" : "Sign and submit"}
      </Button>
    </div>}
    {managerView && request.status === "awaiting_manager" && <div className="space-y-3 border-t pt-3">
      <div className="space-y-2 rounded bg-muted/30 p-3"><p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Manager countersignature wording</p><p className="text-sm">{request.managerConsentText}</p></div>
      <div className="space-y-1.5 sm:max-w-sm"><Label htmlFor={`manager-sign-name-${request.id}`}>Type your full name</Label>
        <Input id={`manager-sign-name-${request.id}`} maxLength={200} value={managerName} onChange={(e) => setManagerName(e.target.value)} data-testid={`input-manager-sign-name-${request.id}`} /></div>
      <label className="flex items-start gap-2 text-sm"><Checkbox checked={managerAffirm} onCheckedChange={(v) => setManagerAffirm(v === true)} />
        <span>I reviewed the staff member's signature and this exact PDF version. I intend my typed name to countersign this record.</span></label>
      <Button size="sm" disabled={!managerName.trim() || !managerAffirm || busy} onClick={() => void doAction("countersign")} data-testid={`button-countersign-document-${request.id}`}>
        {busy ? "Recording…" : "Countersign"}
      </Button>
    </div>}
    {managerView && ["awaiting_staff", "awaiting_manager"].includes(request.status) && <div className="flex flex-wrap items-end gap-2 border-t pt-3">
      <div className="min-w-[220px] flex-1 space-y-1"><Label htmlFor={`withdraw-reason-${request.id}`}>Reason to withdraw</Label>
        <Input id={`withdraw-reason-${request.id}`} value={withdrawReason} maxLength={2000} onChange={(e) => setWithdrawReason(e.target.value)} /></div>
      <Button size="sm" variant="destructive" disabled={!withdrawReason.trim() || busy} onClick={() => void doAction("withdraw")} data-testid={`button-withdraw-signing-${request.id}`}>Withdraw</Button>
    </div>}
    {request.status === "withdrawn" && <p className="text-xs text-muted-foreground">Withdrawn by {request.withdrawnByName} on {request.withdrawnAt && formatTime(request.withdrawnAt)}. {request.withdrawalReason}</p>}
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
  </article>;
}

function EventLine({ label, event }: { label: string; event: PersonnelSigningRequest["events"][number] }) {
  return <div className="flex gap-2 rounded bg-emerald-50 p-2 text-xs text-emerald-900">
    <CheckCircle2 className="h-4 w-4 shrink-0" />
    <p><span className="font-medium">{label}:</span> {event.typedName} · authenticated account {event.signerName} ({event.signerRole}) · {formatTime(event.signedAt)}</p>
  </div>;
}
