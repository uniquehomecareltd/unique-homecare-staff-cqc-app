import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Link } from "wouter";
import { retryClientSourceDocumentScan } from "@workspace/api-client-react";

type SourceIds = {
  feedback: number[]; spotChecks: number[]; audits: number[];
  familySurveys: number[]; responsiveCare: number[]; carePlans: number[]; sourceDocuments: string[];
};
const EMPTY: SourceIds = {
  feedback: [], spotChecks: [], audits: [], familySurveys: [], responsiveCare: [], carePlans: [], sourceDocuments: [],
};
type Finding = {
  type: "supported" | "possible_discrepancy" | "missing_evidence";
  summary: string; sourceRefs: string[]; sourceHashes: Record<string, string>; kloeQuestionId: number | null;
};
type Review = {
  enabled: boolean; acknowledgedAt: string | null; acknowledgedBy: string | null;
  version: number; consentVersion: number; requiredConsentVersion: number; sourceIds: SourceIds;
  status: "off" | "pending" | "running" | "ready" | "failed" | "not_reviewed" | "needs_consent";
  stale: boolean; error: string | null; analysedAt: string | null;
  comparisonBlocker?: string | null;
  model: string | null; fingerprint: string | null; profileVersion: number | null;
  findings: Finding[];
  comparedSources: { ref: string; sha256: string }[];
};
type Candidate = {
  id: number | string; label: string; scanStatus?: "pending" | "clean" | "rejected" | "error";
  scanInProgress?: boolean; scanRetryAvailable?: boolean; extractionError?: string | null;
};
type Candidates = Record<keyof SourceIds, Candidate[]> & {
  questions: { id: number; label: string; kloeId: number }[];
  careClientLinked: boolean;
  currentCarePlanId: number | null;
};
const GROUPS: { key: keyof SourceIds; label: string }[] = [
  { key: "feedback", label: "Client feedback" },
  { key: "spotChecks", label: "Visit spot checks" },
  { key: "audits", label: "Monthly audits" },
  { key: "familySurveys", label: "Family survey responses (submitted only)" },
  { key: "responsiveCare", label: "Responsive-care records (confirm client manually)" },
  { key: "carePlans", label: "Linked care-client plans (current included automatically; select historical)" },
  { key: "sourceDocuments", label: "All PDFs owned by this profile (included automatically)" },
];
const SOURCE_PREFIX: Record<keyof SourceIds, string> = {
  feedback: "feedback", spotChecks: "spot", audits: "audit", familySurveys: "family",
  responsiveCare: "responsive", carePlans: "care-plan", sourceDocuments: "document",
};
const KLOE_THEMES: Record<string, string> = {
  S: "Safe", E: "Effective", C: "Caring", R: "Responsive", W: "Well-led",
};

async function request<T>(id: string, suffix = "", init?: RequestInit): Promise<T> {
  const response = await fetch(`/api/client-profiles/${encodeURIComponent(id)}/cross-check${suffix}`, {
    credentials: "include", cache: "no-store", ...init,
  });
  if (!response.ok) {
    const body = await response.json().catch(() => ({})) as { error?: string };
    throw new Error(body.error ?? `AI comparison request failed (${response.status})`);
  }
  return response.json() as Promise<T>;
}

export function ClientCrossCheck({ id, status, disabled, profileVersion }: {
  id: string; status: string; disabled: boolean; profileVersion: number;
}) {
  const [review, setReview] = useState<Review | null>(null);
  const [candidates, setCandidates] = useState<Candidates | null>(null);
  const [selected, setSelected] = useState<SourceIds>(EMPTY);
  const [enabled, setEnabled] = useState(false);
  const [acknowledged, setAcknowledged] = useState(false);
  const [search, setSearch] = useState<Record<keyof SourceIds, string>>(
    Object.fromEntries(Object.keys(EMPTY).map((key) => [key, ""])) as Record<keyof SourceIds, string>);
  const [manualId, setManualId] = useState<Record<keyof SourceIds, string>>(
    Object.fromEntries(Object.keys(EMPTY).map((key) => [key, ""])) as Record<keyof SourceIds, string>);
  const [lookup, setLookup] = useState<{ group: "familySurveys" | "responsiveCare"; id: number } | null>(null);
  const [lookupError, setLookupError] = useState("");
  const [dirty, setDirty] = useState(false);
  const dirtyRef = useRef(false);
  const [busy, setBusy] = useState(false);
  const [busyAction, setBusyAction] = useState<"saving" | "comparing" | "scanning" | null>(null);
  const [retryingDocument, setRetryingDocument] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [actionMessage, setActionMessage] = useState("");
  const [refreshError, setRefreshError] = useState("");
  const refreshing = useRef(false);
  const generation = useRef(0);

  const refresh = useCallback(async () => {
    if (refreshing.current) return;
    refreshing.current = true;
    const currentGeneration = generation.current;
    try {
      const [data, options] = await Promise.all([
        request<Review>(id), request<Candidates>(id, "/candidates"),
      ]);
      if (currentGeneration !== generation.current) return;
      setRefreshError("");
      setReview(data);
      setCandidates(options);
      setActionMessage((message) => !message || data.status === "pending" || data.status === "running" ? message :
        data.status === "failed" ? "Comparison failed. See the error below." :
        data.status === "ready" && !data.stale ? "Comparison completed." : "");
      if (!dirtyRef.current) {
        setSelected(data.sourceIds);
        setEnabled(data.enabled);
      }
    } finally { refreshing.current = false; }
  }, [id]);

  useEffect(() => {
    let active = true;
    generation.current++;
    dirtyRef.current = false;
    setReview(null); setCandidates(null); setDirty(false); setError(""); setRefreshError(""); setActionMessage(""); setAcknowledged(false);
    Promise.all([request<Review>(id), request<Candidates>(id, "/candidates")])
      .then(([data, options]) => {
        if (!active) return;
        setReview(data); setCandidates(options); setSelected(data.sourceIds); setEnabled(data.enabled);
      }).catch((e: Error) => { if (active) setError(e.message); });
    const tick = () => { if (active && document.visibilityState === "visible") void refresh().catch((e: Error) => setRefreshError(e.message)); };
    window.addEventListener("focus", tick);
    document.addEventListener("visibilitychange", tick);
    return () => {
      active = false; generation.current++;
      window.removeEventListener("focus", tick); document.removeEventListener("visibilitychange", tick);
    };
  }, [id, refresh, profileVersion]);

  function changeIds(group: keyof SourceIds, value: number | string) {
    const selections = selected[group] as (number | string)[];
    const changed = selections.includes(value) ? selections.filter((id) => id !== value) : [...selections, value];
    setSelected((current) => ({
      ...current,
      [group]: changed,
    }));
    dirtyRef.current = true; setDirty(true);
  }

  async function save() {
    if (!review || busy || disabled || (enabled &&
      (!review.enabled || review.consentVersion < review.requiredConsentVersion) && !acknowledged)) return;
    setBusy(true); setBusyAction("saving"); setError(""); setActionMessage(comparisonBlocked
      ? "Saving selections; comparison remains paused…" : "Saving selections and starting the comparison…");
    try {
      const data = await request<Review>(id, "", {
        method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          enabled, acknowledged: enabled && (acknowledged ||
            review.enabled && review.consentVersion === review.requiredConsentVersion),
          version: review.version, feedbackIds: selected.feedback,
          spotCheckIds: selected.spotChecks, auditIds: selected.audits,
          familySurveyIds: selected.familySurveys, responsiveCareIds: selected.responsiveCare,
          carePlanIds: selected.carePlans, sourceDocumentIds: selected.sourceDocuments,
        }),
      });
      dirtyRef.current = false; setDirty(false); setAcknowledged(false);
      setReview(data); setSelected(data.sourceIds); setEnabled(data.enabled);
      setActionMessage(!data.enabled ? "AI comparison disabled." :
        data.comparisonBlocker ? "Selections saved. Comparison is paused until current sources are eligible." :
        data.status === "failed" ? "Saved selections, but the comparison failed. See the error below." :
        data.status === "ready" ? "Selections saved and comparison completed." :
        "Selections saved. Comparison is in progress; its evidence will appear when all passes finish.");
    } catch (e) { setError((e as Error).message); setActionMessage(""); }
    finally { setBusy(false); setBusyAction(null); }
  }

  async function retry() {
    if (!review?.enabled || dirtyRef.current || busy || disabled || comparisonBlocked ||
        ["pending", "running"].includes(review.status) ||
        review.consentVersion !== review.requiredConsentVersion || status !== "reviewed") return;
    setBusy(true); setBusyAction("comparing"); setError("");
    setActionMessage("Comparing saved selections…");
    try {
      const data = await request<Review>(id, "/retry", { method: "POST" });
      setReview(data);
      setActionMessage(data.status === "failed" ? "Comparison failed. See the error below." :
        data.status === "ready" ? "Comparison completed." :
        "Comparison is in progress; its evidence will appear when all passes finish.");
    } catch (e) { setError((e as Error).message); setActionMessage(""); }
    finally { setBusy(false); setBusyAction(null); }
  }
  async function retryDocumentScan(documentId: string) {
    const doc = candidates?.sourceDocuments.find(item => item.id === documentId);
    if (!doc?.scanRetryAvailable || doc.scanInProgress || busy || disabled) return;
    setBusy(true); setBusyAction("scanning"); setRetryingDocument(documentId); setError(""); setActionMessage("");
    try {
      await retryClientSourceDocumentScan(id, documentId);
      await refresh();
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); setBusyAction(null); setRetryingDocument(null); }
  }

  const compared = new Map(review?.comparedSources.map((source) => [source.ref, source.sha256]) ?? []);
  const blockedDocuments = candidates?.sourceDocuments.filter((item) => item.scanStatus !== "clean" || !!item.extractionError) ?? [];
  const blockedPlans = candidates?.carePlans.filter(item =>
    (item.id === candidates.currentCarePlanId || selected.carePlans.includes(Number(item.id))) &&
    item.scanStatus !== undefined && item.scanStatus !== "clean") ?? [];
  const comparisonBlocked = !candidates || !!refreshError || !!review?.comparisonBlocker ||
    blockedDocuments.length > 0 || blockedPlans.length > 0 || candidates.sourceDocuments.length > 20;
  const complete = review?.enabled && review.status === "ready" && !review.stale && !comparisonBlocked;
  const scanning = [...blockedDocuments, ...blockedPlans].some(item => item.scanInProgress);
  const pendingDocuments = [...blockedDocuments, ...blockedPlans].some(item => item.scanStatus === "pending");
  const verifyOlderRecord = async (group: "familySurveys" | "responsiveCare") => {
    const recordId = Number(manualId[group]);
    setLookup(null); setLookupError("");
    try {
      const options = await request<Candidates>(id, `/candidates?lookupGroup=${group}&lookupId=${recordId}`);
      setCandidates(options);
      if (!options[group].some((item) => item.id === recordId))
        throw new Error(group === "familySurveys" ? "No submitted family response has that ID." : "No responsive-care record has that ID.");
      setLookup({ group, id: recordId });
    } catch (e) { setLookupError((e as Error).message); }
  };
  useEffect(() => {
    if (!pendingDocuments && !(review?.enabled && ["pending", "running"].includes(review.status))) return;
    let attempts = 0;
    const interval = window.setInterval(() => {
      if (document.visibilityState !== "visible") return;
      if (++attempts >= 150) window.clearInterval(interval);
      void refresh().catch((e: Error) => setRefreshError(e.message));
    }, 4000);
    return () => window.clearInterval(interval);
  }, [pendingDocuments, review?.enabled, review?.status, refresh]);
  const kloeGroups = candidates?.questions.reduce((groups, question) => {
    const code = question.label.split(" · ")[0];
    const theme = KLOE_THEMES[code.charAt(0).toUpperCase()] ?? "Other";
    if (!groups.has(theme)) groups.set(theme, new Set<number>());
    groups.get(theme)!.add(question.id);
    return groups;
  }, new Map<string, Set<number>>()) ?? new Map<string, Set<number>>();

  return <section className="rounded-xl border bg-card p-4 shadow-sm space-y-4" aria-label="Automatic care-plan cross-check">
    <div>
      <h2 className="font-semibold">Automatic care-plan cross-check</h2>
      <p className="text-sm text-muted-foreground">
        Opt in separately for this client. When enabled, all reviewed profile sections (including contacts)
        and explicitly selected feedback (including its actions), spot checks, monthly audits (including checklist
        answers), family surveys, responsive-care records and historical care plans are compared with KLOE questions.
        All profile-owned PDFs, linked care-client care fields and its most recently uploaded care plan are included
        automatically after this expanded consent.
        Changes saved to a linked record or reviewed profile trigger a new check before that save finishes.
        A pending check can also resume when this manager page opens or refreshes. Original PDFs are not processed.
      </p>
    </div>
    {status !== "reviewed" && <p className="text-sm text-amber-800">Review and save this profile before AI comparisons can run. Draft profiles are never sent.</p>}
    {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
    {!review && !error && <p className="text-sm">Loading AI review settings…</p>}
    {review && <>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-1" checked={enabled} disabled={busy || disabled}
          onChange={(e) => { setEnabled(e.target.checked); dirtyRef.current = true; setDirty(true); }} />
        Automatically compare this client's selected care records with AI
      </label>
      <p className="text-xs text-muted-foreground">
        Manually confirm each record belongs to this client; names and references are not automatically matched.
        OpenAI is accessed through Replit AI Integrations without an API key; processing uses your Replit credits.
         The reviewed profile's contact section (including names/phone numbers entered there) is included.
         Profile names, dates of birth, staff-personnel records, private manager review notes, survey tokens,
         respondent names and original file bytes are excluded; complete extracted document text is sent.
         Free-text narratives can still identify people. Confirm your organisation's lawful basis before enabling.
        Findings are retained in this app until disabled and may be processed externally under the provider's terms.
        They are for manager review, not proof of care, clinical advice or a CQC rating; no records change automatically.
      </p>
       {dirty && <p className="text-sm font-medium text-amber-800">Selection changes are not saved or compared yet. {comparisonBlocked
         ? "Save selections to keep your choices; comparison waits until the current source blockers are resolved."
         : "Save and compare to update this client's KLOE review."}</p>}
       {enabled && (!review.enabled || review.consentVersion < review.requiredConsentVersion) && <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-1" checked={acknowledged} disabled={busy || disabled}
           onChange={(e) => { setAcknowledged(e.target.checked); dirtyRef.current = true; setDirty(true); }} />
         {review.status === "needs_consent" ? "Previous consent is paused. I explicitly renew consent for the expanded source types and complete extracted document text described above." :
           "I confirm confidential AI processing of this reviewed profile and the records selected below is authorised."}
      </label>}
       {candidates && <p className="text-xs text-muted-foreground">
         {candidates.careClientLinked
           ? "A care-client record is explicitly linked. Its care fields and current plan are included; historical plans require selection below."
           : "No care-client record is linked. Care-client fields and historical/current care plans cannot be included until a manager links one."}
         {" "}Service-wide files, staff records and name-only matches are not included.
         Unreadable, quarantined or oversized owned PDFs or selected plans block the entire comparison with an explicit error; nothing is silently truncated.
       </p>}
       {enabled && blockedDocuments.length > 0 && <div className="rounded border border-amber-300 bg-amber-50 p-3 text-sm">
          <p className="font-medium">Current documents block this client's overall comparison</p>
          <p className="mt-1">Every profile-owned PDF is automatically included. Wait for an active scan to finish; do not restart it. A manager can explicitly retry a failed or interrupted scan once its lease expires. Clean PDFs must also have readable text. Rejected files require manager review; do not bypass quarantine.</p>
         <ul className="mt-2 space-y-2">{blockedDocuments.map((doc) => <li key={doc.id} className="break-all">
           {doc.label} ({doc.id}){" "}
            {doc.scanInProgress ? <span>Scan in progress — wait for its result.</span> :
              doc.scanStatus === "pending" && doc.scanRetryAvailable ? <span>Previous scan interrupted; explicit retry available.</span> : null}
            {(doc.scanStatus === "error" || doc.scanStatus === "pending" || !!doc.extractionError) &&
              <Button size="sm" variant="outline" disabled={busy || disabled || doc.scanInProgress || !doc.scanRetryAvailable} onClick={() => void retryDocumentScan(String(doc.id))}>
               {retryingDocument === doc.id ? "Retrying scan…" : "Retry document scan"}
             </Button>}
         </li>)}</ul>
         <a className="mt-2 inline-block text-primary underline" href="#source-documents-title">Go to Original source documents</a>
       </div>}
       {enabled && blockedPlans.length > 0 && <div className="rounded border border-amber-300 bg-amber-50 p-3 text-sm" role="status">
         <p>Included care plans must finish their scans before comparison. Wait for active scans; a manager can retry interrupted or failed scans on the linked care-client page.</p>
         <ul>{blockedPlans.map(plan => <li key={plan.id}>{plan.label}{plan.scanInProgress ? " · Scan in progress — wait." : ""}</li>)}</ul>
       </div>}
       {enabled && review.comparisonBlocker && <p className="text-sm text-amber-800" role="status">Current source blocker: {review.comparisonBlocker}</p>}
       {enabled && candidates && candidates.sourceDocuments.length > 20 && <p className="text-sm text-amber-800">More than 20 owned PDFs: comparison is blocked; no documents will be silently excluded.</p>}
       {refreshError && <p className="text-sm text-destructive" role="alert">Current source status could not be refreshed: {refreshError}. Comparison is paused until a successful refresh.</p>}
      {candidates && GROUPS.map(({ key, label }) => <fieldset key={key} className="rounded border p-3 space-y-2">
         <legend className="px-1 text-sm font-medium">{label} · {key === "sourceDocuments"
           ? candidates[key].length > 20 ? "more than 20 owned: blocked, none sent" :
             `${candidates[key].length} owned / automatically included` : `${selected[key].length} selected`}</legend>
        <input type="search" className="w-full rounded border bg-background px-3 py-2 text-sm"
          placeholder="Filter records by reference, date or number" value={search[key]}
          onChange={(e) => setSearch((previous) => ({ ...previous, [key]: e.target.value }))} />
        <div className="max-h-36 overflow-y-auto space-y-1">
          {candidates[key].filter((item) => item.label.toLowerCase().includes(search[key].toLowerCase()))
             .map((item) => {
                const automaticallyIncluded = key === "sourceDocuments" ||
                  key === "carePlans" && item.id === candidates.currentCarePlanId;
               const included = automaticallyIncluded || (selected[key] as (number | string)[]).includes(item.id);
               const saved = automaticallyIncluded || (review.sourceIds[key] as (number | string)[]).includes(item.id);
               const ref = `${SOURCE_PREFIX[key]}:${item.id}`;
               const comparedHash = complete && saved ? compared.get(ref) : undefined;
               return <div key={item.id} className="flex items-start gap-2 text-xs">
               <label className="flex items-start gap-2">
               {automaticallyIncluded
                ? <span className="font-semibold text-primary" aria-label="Automatically included">✓</span>
                : <input type="checkbox" className="mt-0.5" checked={(selected[key] as (number | string)[]).includes(item.id)}
                  disabled={busy || disabled || (!(selected[key] as (number | string)[]).includes(item.id) && selected[key].length >= 20)}
                  onChange={() => changeIds(key, item.id)} />}
               {item.label}
               </label>
                {(key === "familySurveys" || key === "responsiveCare") &&
                  <Link href={`${key === "familySurveys" ? "/family-surveys" : "/responsive-care"}?record=${item.id}`}
                    className="text-primary underline shrink-0">View original #{item.id}</Link>}
               {enabled && included && <span className={`shrink-0 ${comparedHash ? "text-emerald-800" : "text-amber-800"}`}>
                 {comparedHash ? <span title={`SHA-256 of compared source data: ${comparedHash}`}>Compared · SHA-256 {comparedHash.slice(0, 12)}</span> :
                   !saved ? "Not saved" : item.scanStatus === "rejected" ? "Blocked · rejected" :
                   item.scanStatus === "error" ? "Blocked · scan error" :
                   item.scanStatus === "pending" ? "Blocked · scan pending" :
                    item.extractionError ? "Blocked · unreadable text" :
                   "Not in a current successful comparison"}
               </span>}
             </div>;
             })}
          {selected[key].filter((id) => !candidates[key].some((item) => item.id === id)).map((id) =>
             <label key={`missing-${id}`} className="flex items-start gap-2 text-xs text-amber-800">
               <input type="checkbox" checked disabled={busy || disabled} onChange={() => changeIds(key, id)} />
               Record #{id} is unavailable, pending (family survey), or deleted. Deselect before saving if no longer eligible.
            </label>)}
          {!candidates[key].length && <p className="text-xs text-muted-foreground">No recent records available.</p>}
        </div>
        {key !== "sourceDocuments" && <div className="flex gap-2 items-center">
          <input className="rounded border bg-background px-2 py-1 text-xs w-28" type="number" min="1"
            placeholder="Older record ID" value={manualId[key]}
             onChange={(e) => { setManualId((previous) => ({ ...previous, [key]: e.target.value })); setLookup(null); setLookupError(""); }} />
          <Button type="button" size="sm" variant="outline" disabled={busy || disabled || selected[key].length >= 20 ||
            !Number.isSafeInteger(Number(manualId[key])) || Number(manualId[key]) < 1}
             onClick={() => {
               if (key === "familySurveys" || key === "responsiveCare") {
                 void verifyOlderRecord(key);
                 return;
               }
              const id = Number(manualId[key]);
              if (!(selected[key] as number[]).includes(id)) changeIds(key, id);
              setManualId((previous) => ({ ...previous, [key]: "" }));
             }}>{key === "familySurveys" || key === "responsiveCare" ? "Look up ID" : "Select by exact ID"}</Button>
           {(key === "familySurveys" || key === "responsiveCare") && lookup?.group === key &&
             <Button type="button" size="sm" disabled={busy || disabled || selected[key].length >= 20}
               onClick={() => { if (!(selected[key] as number[]).includes(lookup.id)) changeIds(key, lookup.id); setLookup(null); setManualId((previous) => ({ ...previous, [key]: "" })); }}>
               Link verified #{lookup.id}
             </Button>}
        </div>}
         {(key === "familySurveys" || key === "responsiveCare") && lookupError && <p className="text-xs text-destructive" role="alert">{lookupError}</p>}
      </fieldset>)}
      {enabled && !Object.values(selected).some((items) => items.length) &&
        !candidates?.careClientLinked && !candidates?.sourceDocuments.length &&
        <p className="text-xs text-amber-800">No client records selected or linked. Only this reviewed profile and KLOE questions can be compared until records are explicitly linked.</p>}
       <div className="flex flex-wrap items-center gap-3">
         <Button type="button" size="sm" disabled={!dirty || busy || disabled ||
          (enabled && (!review.enabled || review.consentVersion < review.requiredConsentVersion) && !acknowledged)}
            onClick={() => void save()}>{busyAction === "saving" ? enabled ? comparisonBlocked ? "Saving selections…" : "Saving and comparing…" : "Disabling…" :
              enabled ? comparisonBlocked ? "Save selections" : "Save and compare" : "Save / disable AI"}</Button>
         {review.enabled && <Button type="button" size="sm" variant="outline"
           disabled={busy || disabled || dirty || status !== "reviewed" ||
              comparisonBlocked || ["pending", "running"].includes(review.status) ||
             review.consentVersion !== review.requiredConsentVersion}
           onClick={() => void retry()}>{busyAction === "comparing" ? "Comparing…" :
             review.status === "failed" ? "Retry comparison" : "Run comparison again"}</Button>}
          <Button type="button" size="sm" variant="outline" disabled={busy || disabled}
            onClick={() => void refresh().catch((e: Error) => setRefreshError(e.message))}>Refresh source status</Button>
      </div>
        {!dirty && review.enabled && <p className="text-xs text-muted-foreground">
          {comparisonBlocked ? "Selections are saved. Comparison is paused until all currently included sources are eligible; no selection changes are needed." :
            status !== "reviewed" ? "Selections are saved. Review and save this profile before comparing." :
            review.consentVersion !== review.requiredConsentVersion ? "Selections are saved. Renew confidential AI consent before comparing." :
            ["pending", "running"].includes(review.status) ? "Selections are saved. Comparison is in progress; wait for all passes to finish." :
            `Selections are saved. Use ${review.status === "failed" ? "Retry comparison" : "Run comparison again"} to check them now; no changes are needed before rerunning.`}
        </p>}
        {actionMessage && !comparisonBlocked && <p className="text-sm" role="status">{actionMessage}</p>}
      <p className="text-xs text-muted-foreground" aria-live="polite">
         {busy ? busyAction === "scanning" ? "Retrying document scan…" :
           enabled ? "Checking… your consented comparison is being processed." : "Disabling AI… please wait." :
          review.status === "off" ? "Off. No comparison is sent." :
          review.status === "needs_consent" ? "Paused: updated consent must be explicitly renewed. No comparison is sent." :
          review.status === "not_reviewed" ? "Waiting for manager review of the profile." :
           comparisonBlocked ? scanning ? "Waiting for the current document scan. Comparison has not restarted." : "Comparison paused by current source blockers." :
          review.status === "running" ? "AI comparison is running…" :
          review.status === "failed" ? "Comparison failed." :
          review.stale ? "Sources changed; comparison will update on refresh." :
           review.status === "ready" ? "Current comparison ready." :
           "Comparison pending. Large selections are processed in complete, source-cited passes; keep this page open for updates. No findings are shown until every pass and the joint review succeed."}
        {review.analysedAt && ` Last checked ${new Date(review.analysedAt).toLocaleString()}.`}
        {review.profileVersion && ` Profile version ${review.profileVersion}.`}
        {review.acknowledgedAt && ` Authorised ${new Date(review.acknowledgedAt).toLocaleString()}.`}
        {review.fingerprint && ` Source fingerprint ${review.fingerprint.slice(0, 12)}.`}
      </p>
        {review.error && (comparisonBlocked || /Selected document|Selected care plan|quarantined/.test(review.error)
          ? <details className="text-xs text-muted-foreground">
            <summary>Last comparison error{review.analysedAt ? ` · ${new Date(review.analysedAt).toLocaleString()}` : ""} (previous attempt)</summary>
            <p>{review.error}</p>
            <p>This is the saved error from the last attempt, not the result of the current scan. Current source status is shown above.</p>
          </details> : <p className="text-sm text-destructive" role="alert">{review.error}</p>)}
        {enabled && !dirty && complete && <div className="space-y-2">
         <h3 className="text-sm font-medium">Overall client KLOE cross-reference · manager review draft</h3>
          <p className="text-xs text-muted-foreground">Compared {review.comparedSources.length} current evidence sources (including the reviewed profile); {review.findings.length} cited suggestions. The evidence list below shows what was included, even when AI cited no finding for a source. This is not a KLOE rating or proof of compliance. A theme without findings is not a pass. Review the underlying records yourself.</p>
          <details className="rounded border p-3 text-xs" open>
            <summary className="cursor-pointer font-medium">Evidence included in this successful comparison ({review.comparedSources.length})</summary>
            <ul className="mt-2 max-h-48 space-y-1 overflow-auto">
              {review.comparedSources.map(({ ref, sha256 }) => {
                const source = GROUPS.flatMap(({ key }) => candidates?.[key].map((item) =>
                  ({ ref: `${SOURCE_PREFIX[key]}:${item.id}`, label: item.label })) ?? [])
                  .find((item) => item.ref === ref);
                const label = source?.label ?? (ref.startsWith("profile:") ? "Reviewed client profile" :
                  ref.startsWith("care-client:") ? "Linked care-client care fields" : ref);
                return <li key={ref} className="break-words">
                  <strong>{label}</strong> · {ref} · SHA-256 {sha256.slice(0, 12)}
                </li>;
              })}
              {!review.comparedSources.length && <li>No current compared evidence. Refresh before relying on any suggestions.</li>}
            </ul>
          </details>
         {Array.from(kloeGroups, ([theme, questionIds]) => {
           const count = review.findings.filter((finding) => finding.kloeQuestionId !== null && questionIds.has(finding.kloeQuestionId)).length;
           return <p key={theme} className="text-xs"><strong>{theme}:</strong> {count ? `${count} cited suggestion${count === 1 ? "" : "s"}` : "No cited suggestions — not assessed as compliant"}</p>;
         })}
          {!!review.findings.filter((finding) => finding.kloeQuestionId === null ||
            !candidates?.questions.some((question) => question.id === finding.kloeQuestionId)).length &&
            <p className="text-xs"><strong>General / uncategorised:</strong> {review.findings.filter((finding) =>
              finding.kloeQuestionId === null || !candidates?.questions.some((question) => question.id === finding.kloeQuestionId)).length} suggestions without a KLOE question reference.</p>}
        {!review.findings.length && <p className="text-sm text-muted-foreground">No findings returned; this does not establish compliance or that care occurred.</p>}
        {review.findings.map((finding, index) => <article key={index} className="rounded border p-3 text-sm">
          <p className="font-medium capitalize">{finding.type.replaceAll("_", " ")}</p>
          <p>{finding.summary}</p>
          <p className="text-xs text-muted-foreground">Sources: {finding.sourceRefs.map((ref, i) =>
            <span key={`${ref}-${i}`}>{i > 0 && ", "}
               {/^spot:[1-9]\d*$/.test(ref)
                 ? <Link href={`/visit-spot-checks/${ref.slice(5)}`} className="underline text-primary">{ref}</Link>
                 : /^document:[0-9a-f-]{36}$/i.test(ref)
                   ? <a href={`/api/client-profiles/${encodeURIComponent(id)}/source-documents/${encodeURIComponent(ref.slice(9))}/download`}
                       className="underline text-primary" target="_blank" rel="noreferrer">{ref} (clean original)</a>
                   : /^feedback:[1-9]\d*$/.test(ref)
                     ? <Link href="/feedback" className="underline text-primary">{ref}</Link>
                     : /^family:[1-9]\d*$/.test(ref)
                       ? <Link href="/family-surveys" className="underline text-primary">{ref}</Link>
                       : /^responsive:[1-9]\d*$/.test(ref)
                         ? <Link href="/responsive-care" className="underline text-primary">{ref}</Link>
                         : /^audit:[1-9]\d*$/.test(ref)
                           ? <Link href="/monthly-audits" className="underline text-primary">{ref}</Link>
                           : ref}
              {finding.sourceHashes?.[ref] && <span title={`SHA-256 of compared source data: ${finding.sourceHashes[ref]}`}>
                {" · SHA-256 "}{finding.sourceHashes[ref].slice(0, 12)}
              </span>}
            </span>)}
            {finding.kloeQuestionId && (() => {
              const question = candidates?.questions.find((item) => item.id === finding.kloeQuestionId);
              return question ? <> · <Link href={`/kloes/${question.kloeId}`} className="underline text-primary">
                {question.label}
              </Link></> : ` · KLOE question #${finding.kloeQuestionId}`;
            })()}</p>
        </article>)}
      </div>}
    </>}
  </section>;
}