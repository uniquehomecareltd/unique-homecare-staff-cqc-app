import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useLocation } from "wouter";
import { useAuth } from "@workspace/replit-auth-web";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { type ClientDetailData, type Client, clientRequest, formatUkDate } from "./CareClients";
import { checkDuplicateClient, type DuplicateClientMatch } from "@/lib/duplicate-client-check";
import { CarePlanPreview } from "@/components/CarePlanPreview";
import { SharedReviewedProfile } from "@/components/SharedReviewedProfile";
import { ClientDocumentDraft } from "@/components/ClientDocumentDraft";
import { ClientForms } from "@/components/client-forms/ClientForms";
import { getCareClientLinkedProfile, type Client as Profile, type GetCareClientLinkedProfile200 } from "@workspace/api-client-react";

const fields: { key: keyof Client; label: string }[] = [
  { key: "careNeeds", label: "Care needs" }, { key: "preferences", label: "Preferences" },
  { key: "communicationConsent", label: "Communication and consent" }, { key: "mobility", label: "Mobility" },
  { key: "personalCare", label: "Personal care" }, { key: "nutrition", label: "Nutrition" },
  { key: "medicationSupport", label: "Medication support" }, { key: "risksInstructions", label: "Risks and instructions" },
];
type Staff = { id: string; firstName: string | null; lastName: string | null; staffCode: string | null; role: string };
type LinkedSource = { id: string; profileId: string; fileName: string; scanStatus: "pending" | "clean" | "error" | "rejected"; extractionError: string | null };
const editableKeys = ["reference", "name", ...fields.map((f) => f.key), "reviewDate"] as (keyof Client)[];
const detailsSignature = (value: Partial<Client>) => JSON.stringify(editableKeys.map((key) => value[key] ?? (key === "reviewDate" ? null : "")));
type LinkedProfile = NonNullable<GetCareClientLinkedProfile200["profile"]>;

export default function ClientDetail({ params }: { params: { id: string } }) {
  const { user } = useAuth();
  const [, navigate] = useLocation();
  const manager = user?.role === "admin";
  const [client, setClient] = useState<ClientDetailData | null>(null);
  const [loadedFor, setLoadedFor] = useState("");
  const [form, setForm] = useState<Partial<Client>>({});
  const [staff, setStaff] = useState<Staff[]>([]);
  const [linkedSources, setLinkedSources] = useState<LinkedSource[]>([]);
  const [linkedSourcesError, setLinkedSourcesError] = useState("");
  const [linkedSourcesLoaded, setLinkedSourcesLoaded] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [planDate, setPlanDate] = useState("");
  const [selectedPlan, setSelectedPlan] = useState("");
  const [error, setError] = useState("");
  const [errorFor, setErrorFor] = useState("");
  const [busy, setBusy] = useState(false);
  const [detailsConflict, setDetailsConflict] = useState(false);
  const [linkedProfile, setLinkedProfile] = useState<LinkedProfile | null>(null);
  const [linkedProfileError, setLinkedProfileError] = useState("");
  const [applyingSuggestions, setApplyingSuggestions] = useState(false);
  const [refreshingApproval, setRefreshingApproval] = useState(false);
  const [appliedMessage, setAppliedMessage] = useState("");
  const path = `/${params.id}`;
  const identity = `${user?.id ?? "signed-out"}:${params.id}`;
  const currentIdentity = useRef(identity);
  const hydratedFor = useRef("");
  const copyInFlight = useRef(false);
  const reloadRequest = useRef(0);
  const baseline = useRef<Client | null>(null);
  const formRef = useRef<Partial<Client>>(form);
  const detailsLocked = applyingSuggestions || refreshingApproval;
  const detailsDirty = baseline.current !== null && detailsSignature(form) !== detailsSignature(baseline.current);
  const updateForm = useCallback((change: Partial<Client> | ((current: Partial<Client>) => Partial<Client>)) => {
    const next = typeof change === "function" ? change(formRef.current) : change;
    formRef.current = next;
    setForm(next);
  }, []);
  currentIdentity.current = identity;
  const reload = useCallback(async () => {
    const requestVersion = ++reloadRequest.current;
    let row: ClientDetailData;
    let linked: { profile: LinkedProfile | null; error?: string } = { profile: null };
    try {
      [row, linked] = await Promise.all([
        clientRequest<ClientDetailData>(path, { cache: "no-store" }),
        manager ? getCareClientLinkedProfile(Number(params.id), { credentials: "include", cache: "no-store" })
          .catch((e: Error) => ({ profile: null, error: e.message })) : Promise.resolve({ profile: null }),
      ]);
    }
    catch (e) {
      if (currentIdentity.current === identity && reloadRequest.current === requestVersion) {
        // Fail closed after revocation or account changes: never leave previously fetched PHI onscreen.
        setClient(null); setLoadedFor("");
        throw e;
      }
      return;
    }
    if (currentIdentity.current !== identity || reloadRequest.current !== requestVersion) return;
    setClient(row);
    setLoadedFor(identity);
    setLinkedProfile(linked.profile); setLinkedProfileError(linked.error ?? "");
    const dirty = baseline.current !== null && detailsSignature(formRef.current) !== detailsSignature(baseline.current);
    if (hydratedFor.current !== identity || !dirty) {
      baseline.current = row;
      updateForm(row);
      setDetailsConflict(false);
      hydratedFor.current = identity;
    } else if (detailsSignature(row) !== detailsSignature(baseline.current!)) {
      // A background refresh must not destroy edits or allow a stale blank
      // form to erase externally approved, sourced care details.
      setDetailsConflict(true);
    }
    setSelectedPlan((old) => {
      const usable = (p: ClientDetailData["plans"][number]) => p.malwareStatus === "clean" && p.hasExtractedText !== false;
      if (old && row.plans.some((p) => String(p.id) === old && usable(p))) return old;
      return String(row.plans.find(usable)?.id ?? "");
    });
    return true;
  }, [identity, path, params.id, manager, updateForm]);
  useEffect(() => {
    setClient(null); setLoadedFor(""); updateForm({}); baseline.current = null;
    setDetailsConflict(false); setLinkedProfile(null); setLinkedProfileError("");
    setApplyingSuggestions(false); setRefreshingApproval(false); setAppliedMessage("");
    setStaff([]); setLinkedSources([]); setLinkedSourcesError(""); setLinkedSourcesLoaded(false);
    setSelectedPlan(""); setError("");
    hydratedFor.current = "";
    reload().catch((e: Error) => { if (currentIdentity.current === identity) { setError(e.message); setErrorFor(identity); } });
    const refresh = () => { void reload().catch((e: Error) => {
      if (currentIdentity.current === identity) { setError(e.message); setErrorFor(identity); }
    }); };
    const interval = window.setInterval(refresh, 30000);
    window.addEventListener("focus", refresh);
    if (manager) fetch("/api/auth/staff", { credentials: "include" }).then(async (r) => {
      if (!r.ok) throw new Error("Could not load staff.");
      return r.json() as Promise<{ staff: Staff[] }>;
    }).then((r) => { if (currentIdentity.current === identity) setStaff(r.staff.filter((s) => s.role === "staff" || s.role === "admin")); })
      .catch((e: Error) => { if (currentIdentity.current === identity) { setError(e.message); setErrorFor(identity); } });
    const refreshSources = () => {
      if (!manager) return;
      void clientRequest<{ documents: LinkedSource[] }>(`${path}/linked-source-documents`)
        .then(({ documents }) => { if (currentIdentity.current === identity) { setLinkedSources(documents); setLinkedSourcesError(""); setLinkedSourcesLoaded(true); } })
        .catch((e: Error) => { if (currentIdentity.current === identity) { setLinkedSources([]); setLinkedSourcesError(e.message); setLinkedSourcesLoaded(true); } });
    };
    refreshSources();
    const sourcesInterval = window.setInterval(refreshSources, 30000);
    window.addEventListener("focus", refreshSources);
    return () => { reloadRequest.current++; window.clearInterval(interval); window.clearInterval(sourcesInterval); window.removeEventListener("focus", refresh); window.removeEventListener("focus", refreshSources); };
  }, [identity, manager, reload, updateForm]);
  async function perform(action: () => Promise<unknown>, refresh = true) {
    setBusy(true); setError("");
    try { await action(); if (refresh && currentIdentity.current === identity) await reload(); }
    catch (e) { if (currentIdentity.current === identity) {
      try { await reload(); } catch { /* reload clears inaccessible records */ }
      setError((e as Error).message); setErrorFor(identity);
    } }
    finally { if (currentIdentity.current === identity) setBusy(false); }
  }
  const cleanPlans = client?.plans.filter((plan) => plan.malwareStatus === "clean" && plan.hasExtractedText !== false) ?? [];
  const hasInProgressPlanScan = Boolean(
    client?.plans.some((plan) => plan.malwareStatus === "pending" && !plan.scanRetryAvailable),
  );
  useEffect(() => {
    if (!hasInProgressPlanScan) return;
    const poll = window.setInterval(() => {
      void reload().catch(() => {});
    }, 4000);
    return () => window.clearInterval(poll);
  }, [hasInProgressPlanScan, reload]);
  const applied = useCallback((profile: Profile) => {
    setRefreshingApproval(true); setAppliedMessage("");
    setLinkedProfile((current) => current?.id === profile.id ? { ...current, version: profile.version } : current);
    void reload().then((refreshed) => {
      if (currentIdentity.current === identity) setAppliedMessage(refreshed
        ? "Approved care-detail suggestions are saved. The Client details fields now show the current stored record."
        : "Suggestions were approved. Refresh client details to check the latest stored record.");
    }).catch((e: Error) => {
      if (currentIdentity.current === identity) { setError(`Suggestions were approved, but details could not be refreshed: ${e.message}`); setErrorFor(identity); }
    }).finally(() => { if (currentIdentity.current === identity) setRefreshingApproval(false); });
  }, [identity, reload]);
  const [dupeMatches, setDupeMatches] = useState<DuplicateClientMatch[]>([]);
  const [archiveReason, setArchiveReason] = useState("");

  async function saveDetailsConfirmed() {
    if (detailsLocked || detailsConflict || !baseline.current?.detailsRevision) return;
    setDupeMatches([]);
    const revision = baseline.current.detailsRevision;
    const sent = Object.fromEntries(editableKeys.map((key) => [key, formRef.current[key] ?? (key === "reviewDate" ? null : "")])) as unknown as Client;
    await perform(async () => {
      const saved = await clientRequest<Client>(path, {
        method: "PATCH", headers: { "Content-Type": "application/json", "If-Match": `"${revision}"` }, body: JSON.stringify(sent),
      });
      if (currentIdentity.current !== identity) return;
      reloadRequest.current++;
      baseline.current = saved;
      setDetailsConflict(false); setAppliedMessage("");
      // Keep anything typed while the request was in flight; accept only fields unchanged since submit.
      updateForm((current) => {
        const next = { ...current };
        for (const key of editableKeys) {
          if (current[key] === sent[key]) (next as Record<string, unknown>)[key] = saved[key];
        }
        return next;
      });
    });
  }

  async function saveDetails() {
    if (detailsLocked || detailsConflict || !baseline.current?.detailsRevision) return;
    const nextName = (formRef.current.name ?? "").trim();
    const prevName = (baseline.current.name ?? "").trim();
    if (nextName && nextName !== prevName) {
      const matches = await checkDuplicateClient({ name: nextName, excludeCareClientId: client?.id ?? null });
      if (matches.length > 0) {
        setDupeMatches(matches);
        return;
      }
    }
    await saveDetailsConfirmed();
  }
  if (!client || loadedFor !== identity) return <div><Link href="/clients">← Clients</Link><p role="alert">{errorFor === identity ? error : "Loading client…"}</p></div>;
  return <div className="space-y-6 pb-12">
    <Link href="/clients" className="text-sm text-primary">← All clients</Link>
    <div><h1 className="text-2xl font-bold">{client.name}</h1><p className="text-sm text-muted-foreground">Reference {client.reference} · Confidential care plan</p></div>
    {manager && client.archivedAt && (
      <div role="status" className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950 flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <p className="font-semibold">Archived (leaver) · {formatUkDate(client.archivedAt)}</p>
          {client.archivedReason && <p className="text-xs">Reason: {client.archivedReason}</p>}
          <p className="text-xs text-amber-900">Hidden from active care plans and staff dashboards; preserved for the CQC audit trail.</p>
        </div>
        <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => {
          void perform(() => clientRequest(`${path}/restore`, { method: "POST" }));
        }}>Restore to active</Button>
      </div>
    )}
    {error && errorFor === identity && <p role="alert" className="text-sm text-destructive">{error}</p>}
    <SharedReviewedProfile key={identity} careClientId={client.id} identity={identity} />
    <section className="rounded-lg border bg-card p-5 space-y-4">
      <h2 className="text-lg font-semibold">Client details</h2>
      <fieldset disabled={detailsLocked} className="grid gap-4 md:grid-cols-2">
        {(["reference", "name"] as const).map((key) => <div key={key}>
          <Label htmlFor={key}>{key === "name" ? "Name" : "Reference"}</Label>
          {manager ? <Input id={key} value={form[key] ?? ""} maxLength={key === "name" ? 160 : 80} onChange={(e) => updateForm((current) => ({ ...current, [key]: e.target.value }))} /> : <p>{client[key]}</p>}
        </div>)}
        {fields.map(({ key, label }) => <div key={key} className="md:col-span-2">
          <Label htmlFor={key}>{label}</Label>
          {manager ? <Textarea id={key} maxLength={10000} value={String(form[key] ?? "")} onChange={(e) => updateForm((current) => ({ ...current, [key]: e.target.value }))} /> :
            <p className="whitespace-pre-wrap text-sm">{String(client[key] ?? "") || "Not recorded"}</p>}
        </div>)}
        <div><Label htmlFor="reviewDate">Review date</Label>
          {manager ? <Input id="reviewDate" type="date" value={form.reviewDate ?? ""} onChange={(e) => updateForm((current) => ({ ...current, reviewDate: e.target.value || null }))} /> : <p>{client.reviewDate ?? "Not set"}</p>}
        </div>
      </fieldset>
      {manager && <>
        <p className="text-sm text-muted-foreground">These eight care details are staff-facing records, separate from the reviewed profile above and KLOE comparison. Documents do not fill these fields just by being scanned or compared. Review and apply sourced proposals in the panel immediately below.</p>
        <p className="text-xs text-muted-foreground">Set the review date manually after your review; it is never inferred from a PDF date.</p>
        {detailsConflict && <p role="alert" className="text-sm text-destructive">Client details changed elsewhere while you were editing. Your unsaved text is preserved, but Save details and approval are blocked to avoid overwriting the latest record. Copy any edits you need, then discard to load the latest details.</p>}
        {dupeMatches.length > 0 && (
          <div role="alert" className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 space-y-2">
            <p className="font-semibold">Possible duplicate client detected</p>
            <ul className="list-disc pl-4 text-xs space-y-1">
              {dupeMatches.map((m) => (
                <li key={`${m.kind}:${m.id}`}>
                  <span className="font-medium">{m.name}</span> ({m.kind === "client_profile" ? "Client Profile" : "Care Plan"}
                  {m.reference ? ` · Ref ${m.reference}` : ""}) — {m.reason}
                </li>
              ))}
            </ul>
            <div className="flex gap-2">
              <Button type="button" variant="outline" size="sm" onClick={() => setDupeMatches([])}>Cancel</Button>
              <Button type="button" size="sm" onClick={() => void saveDetailsConfirmed()} disabled={busy}>Save anyway</Button>
            </div>
          </div>
        )}
        {(detailsDirty || detailsConflict) && <Button variant="outline" disabled={busy || detailsLocked} onClick={() => {
          if (!window.confirm("Discard your unsaved client-detail edits and load the latest stored details?")) return;
          baseline.current = client; updateForm(client); setDetailsConflict(false);
          void reload().catch((e: Error) => { setError(e.message); setErrorFor(identity); });
        }}>Discard edits and load latest details</Button>}
        <Button disabled={busy || detailsLocked || detailsConflict || !client.detailsRevision} onClick={() => void saveDetails()}>Save details</Button>
        <Button variant="outline" disabled={busy || detailsLocked} onClick={() => void perform(() => reload(), false)}>Refresh client details</Button>
        {!client.detailsRevision && <p role="alert" className="text-sm text-destructive">The client details revision is unavailable. Refresh client details before saving; saving is paused to prevent overwriting a newer record.</p>}
        {detailsLocked && <p role="status" className="text-sm">Applying approved suggestions and refreshing Client details…</p>}
        {appliedMessage && <p role="status" className="text-sm text-primary">{appliedMessage}</p>}
      </>}
    </section>
    {manager && <div className="space-y-3">
      {linkedProfileError ? <p role="alert" className="text-sm text-destructive">Could not check the linked profile: {linkedProfileError}</p> : linkedProfile ? <>
        <p className="text-sm">Explicitly linked profile: <Link href={`/client-profiles/${linkedProfile.id}#source-documents-title`} className="text-primary underline">{linkedProfile.name} · review original PDFs and scans</Link></p>
        <ClientDocumentDraft key={`${identity}:${linkedProfile.id}`} id={linkedProfile.id} profileVersion={linkedProfile.version}
          careDetailsOnly careDetailsRevision={client.detailsRevision} disabled={detailsDirty || detailsConflict || busy || detailsLocked}
          onApplied={applied} onApplyingChange={setApplyingSuggestions} />
      </> : <p className="rounded-lg border p-4 text-sm">No profile is explicitly linked to this care client. To cross-reference PDFs into these eight details, <Link href="/client-profiles" className="text-primary underline">open Client profiles</Link>, verify the correct person and link their profile to this client. Names are never matched automatically.</p>}
    </div>}
    {manager && <section className="rounded-lg border bg-card p-5 space-y-3">
      <h2 className="text-lg font-semibold">Assigned carers and managers</h2>
      <p className="text-sm text-muted-foreground">Staff only see assigned clients; managers retain access to all clients. Assign a manager here when they also provide care.</p>
      {staff.map((person) => <label key={person.id} className="flex gap-2 items-center text-sm">
        <input type="checkbox" checked={client.staffIds.includes(person.id)} disabled={busy}
          onChange={() => perform(() => clientRequest(`${path}/assignments`, { method: "PUT", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ staffIds: client.staffIds.includes(person.id) ? client.staffIds.filter((id) => id !== person.id) : [...client.staffIds, person.id] }),
          }))} />
        {[person.firstName, person.lastName].filter(Boolean).join(" ") || person.staffCode || person.id}
        {person.role === "admin" && <span className="text-muted-foreground">(manager)</span>}
      </label>)}
      {!staff.length && <p>No staff or manager accounts found. Add accounts via Staff Management.</p>}
    </section>}
    <ClientForms key={identity} clientId={client.id} clientName={client.name} />
    <section className="rounded-lg border bg-card p-5 space-y-4">
      <h2 className="text-lg font-semibold">Care plan versions</h2>
      {client.plans.map((p) => <div key={p.id} className="flex flex-wrap items-center justify-between gap-2 border-b py-3">
        <div><p className="font-medium">{p.fileName} {p.latest && <span className="text-xs text-primary">(latest)</span>}</p>
          <p className="text-xs text-muted-foreground">Plan date: {p.planDate ?? "Not supplied"} · Uploaded: {new Date(p.uploadedAt).toLocaleDateString("en-GB")} · {(p.fileSize / 1024).toFixed(0)} KB</p>
          <p className={`text-sm ${p.malwareStatus === "clean" ? (p.hasExtractedText === false ? "text-amber-700" : "text-muted-foreground") : "text-destructive"}`}>
            {p.malwareStatus === "clean"
              ? p.hasExtractedText === false ? "Malware check passed — no extractable text" : "Malware check passed"
              : p.malwareStatus === "rejected"
                ? "Quarantined — file rejected"
                : p.malwareStatus === "error"
                  ? "Quarantined — check unavailable"
                  : p.scanRetryAvailable
                    ? "Quarantined — malware check needed"
                    : "Malware check in progress"}
            {p.malwareMessage ? ` · ${p.malwareMessage}` : ""}
          </p>
          {p.malwareStatus !== "clean" && <p className="text-xs text-muted-foreground">Downloads and AI drafting are blocked.{!manager && " Ask your manager to check this plan."}</p>}
        </div>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" disabled={busy || p.malwareStatus !== "clean"} onClick={() => void perform(async () => {
            const response = await fetch(`/api/clients/${client.id}/plans/${p.id}/download`, { credentials: "include" });
            if (!response.ok) {
              const body = await response.json().catch(() => ({})) as { error?: string };
              throw new Error(body.error ?? "Could not download this plan.");
            }
            const blob = await response.blob();
            if (currentIdentity.current !== identity) return;
            const url = URL.createObjectURL(blob);
            const link = document.createElement("a"); link.href = url; link.download = p.fileName;
            link.click(); window.setTimeout(() => URL.revokeObjectURL(url), 1000);
          })}>Download original</Button>
          {manager && (p.malwareStatus === "pending" || p.malwareStatus === "error") && <Button size="sm" variant="outline" disabled={busy || !p.scanRetryAvailable}
            onClick={() => void perform(() => clientRequest(`${path}/plans/${p.id}/scan`, { method: "POST" }))}>
            {p.malwareStatus === "pending" ? "Start / retry malware check" : "Retry malware check"}
          </Button>}
          {manager && <Button size="sm" variant="destructive" disabled={busy} onClick={() => {
            if (window.confirm(`Delete ${p.fileName}? This removes the private original and extracted text.`))
              void perform(() => clientRequest(`${path}/plans/${p.id}`, { method: "DELETE" }));
          }}>Delete</Button>}</div>
      </div>)}
      {!client.plans.length && <p className="text-sm text-muted-foreground">No plans uploaded.</p>}
      {manager && <form className="space-y-3" onSubmit={(e) => {
        e.preventDefault();
        if (!file) return;
        void perform(async () => {
          const data = new FormData(); data.append("file", file);
          if (planDate) data.append("planDate", planDate);
          await clientRequest(`${path}/plans`, { method: "POST", body: data });
          setFile(null); setPlanDate(""); (e.target as HTMLFormElement).reset();
        });
      }}>
        <p className="text-sm">Add version (text-based PDF or .docx, up to 10 MB). Legacy .doc must be converted to PDF or .docx.</p>
        <p className="text-sm text-muted-foreground">Files stay quarantined until their malware check passes. If the scanner is unavailable, a manager can retry the check.</p>
        <Input type="file" accept=".pdf,.docx" required onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        <div><Label htmlFor="planDate">Plan date (optional)</Label><Input id="planDate" type="date" value={planDate} onChange={(e) => setPlanDate(e.target.value)} /></div>
        <Button disabled={busy || !file}>Upload private plan</Button>
      </form>}
    </section>
    <section className="rounded-lg border bg-card p-5 space-y-3">
      <h2 className="text-lg font-semibold">AI drafting from a plan</h2>
       <p className="text-sm text-muted-foreground">Preview only. Large plans are processed in bounded complete passes; if too large to process safely, drafting stops without omitting text. Check the original before using. Drafts never save client details or mark care as done.</p>
      {!cleanPlans.length && <div className="space-y-2 text-sm" role="status">
        <p>{client.plans.some((p) => p.malwareStatus === "clean" && p.hasExtractedText === false)
          ? "Checked care plan versions have no extractable text (for example, a scanned or image-only PDF), so AI drafting cannot use them. You can still download the original above."
          : client.plans.length
            ? "No care plan version has passed its malware check yet. A manager can retry pending or failed scans in Care plan versions above; rejected files cannot be used."
            : "No care plan versions have been uploaded for this client. This selector lists care plan versions only—not PDFs attached to the separate client profile."}</p>
        {!manager && <p>Ask your manager to upload and check a care plan version for this client.</p>}
      </div>}
      {manager && <div className="space-y-2 rounded border p-3 text-sm">
          <p className="font-medium">Linked original PDFs (manager only)</p>
          <p>A linked original PDF is not automatically a care plan. Verify it belongs to this client and describes intended care (not a visit log), then explicitly copy it as a new care-plan version. The new version has its own malware scan; no instructions are approved or applied.</p>
          {linkedSourcesError && <p role="alert" className="text-destructive">Could not load linked profile originals: {linkedSourcesError}</p>}
          {linkedSources.map((doc) => <div key={doc.id} className="flex flex-wrap items-center gap-2">
            <Link href={`/client-profiles/${doc.profileId}#source-documents-title`} className="text-primary underline">{doc.fileName} — review original</Link>
            <span className="text-muted-foreground"> · {doc.scanStatus === "clean" ? doc.extractionError ? "Scan clean; extraction failed" : "Scan clean" : `Quarantined (${doc.scanStatus})`}</span>
            {doc.scanStatus === "clean" && !doc.extractionError && <Button size="sm" variant="outline" disabled={busy}
              onClick={() => {
                if (copyInFlight.current || !window.confirm(`Confirm ${doc.fileName} is the intended care plan for ${client.name}, not a care visit log or another person's document. Copy it as a new quarantined care-plan version? No care details or instructions will be approved automatically.`)) return;
                copyInFlight.current = true;
                void perform(() => clientRequest(`${path}/linked-source-documents/${doc.id}/copy-to-plan`, {
                  method: "POST", headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ confirmedCarePlan: true }),
                })).finally(() => { copyInFlight.current = false; });
              }}>Copy to care-plan versions</Button>}
          </div>)}
          {!linkedSourcesLoaded && <p>Checking for linked profile originals…</p>}
          {linkedSourcesLoaded && !linkedSources.length && !linkedSourcesError && <p>No originals are linked from a separate profile. If the PDF belongs to an unlinked profile, find it in <Link href="/client-profiles" className="text-primary underline">Client profiles</Link>, verify the correct client and link it first, then return here to copy. Alternatively upload a verified plan under Care plan versions above.</p>}
      </div>}
      <Label htmlFor="sourcePlan">Select source version</Label>
      <select id="sourcePlan" className="block w-full rounded border p-2" disabled={!cleanPlans.length} value={selectedPlan} onChange={(e) => {
        setSelectedPlan(e.target.value);
      }}>
        {!cleanPlans.length && <option value="">No checked care plan versions available</option>}
        {cleanPlans.map((p) => <option value={p.id} key={p.id}>{p.fileName} ({p.planDate ?? new Date(p.uploadedAt).toLocaleDateString("en-GB")})</option>)}
      </select>
      <CarePlanPreview key={`${identity}:${selectedPlan}`} clientId={client.id} planId={Number(selectedPlan)}
        fields={fields} disabled={detailsLocked || detailsConflict}
        onUse={manager ? (section, text) => updateForm((current) => ({ ...current, [section]: text })) : undefined} />
    </section>
    {manager && !client.archivedAt && (
      <section className="rounded-lg border bg-card p-5 space-y-3">
        <h2 className="text-lg font-semibold">Archive client (leaver)</h2>
        <p className="text-sm text-muted-foreground">
          Hide this client from the active Care Plans list and staff dashboards while keeping their record, care plans and history intact for the CQC audit trail. You can restore them to active at any time.
        </p>
        <div>
          <Label htmlFor="archive-reason">Reason (optional)</Label>
          <Input
            id="archive-reason"
            maxLength={500}
            placeholder="e.g. Service ended, moved to residential care"
            value={archiveReason}
            onChange={(e) => setArchiveReason(e.target.value)}
          />
        </div>
        <Button type="button" variant="outline" disabled={busy} onClick={() => {
          if (!window.confirm(`Archive ${client.name} as a leaver? The record, care plans and history are kept for the CQC audit trail and can be restored at any time.`)) return;
          const reason = archiveReason.trim();
          void perform(async () => {
            await clientRequest(`${path}/archive`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(reason ? { reason } : {}),
            });
            setArchiveReason("");
          });
        }}>Archive client (leaver)</Button>
      </section>
    )}
    {manager && (
      <section className="rounded-lg border border-destructive/40 bg-card p-5 space-y-3">
        <h2 className="text-lg font-semibold text-destructive">Permanent deletion</h2>
        <p className="text-sm text-muted-foreground">
          Deleting a client is permanent and removes their record, staff assignments and uploaded care plan files. Use Archive above instead for leavers so history stays available for CQC inspection.
        </p>
        <Button variant="destructive" disabled={busy} onClick={() => {
          if (window.confirm(`Permanently delete ${client.name}, all assignments and all plan versions?`))
            void perform(async () => { await clientRequest(path, { method: "DELETE" }); navigate("/clients"); }, false);
        }}>Delete client and plans</Button>
      </section>
    )}
  </div>;
}
