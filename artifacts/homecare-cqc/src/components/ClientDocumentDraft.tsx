import { useCallback, useEffect, useRef, useState } from "react";
import type { Client, ClientDocumentDraft } from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { Link } from "wouter";
import { Button } from "@/components/ui/button";
import { SECTION_DEFS, errorMessage } from "@/lib/client-profile";
import { getListClientProfileRevisionsQueryKey } from "@workspace/api-client-react";

const CARE_DETAIL_LABELS: Record<string, string> = {
  careNeeds: "Care needs", preferences: "Preferences", communicationConsent: "Communication and consent",
  mobility: "Mobility", personalCare: "Personal care", nutrition: "Nutrition",
  medicationSupport: "Medication support", risksInstructions: "Risks and instructions",
};
async function request<T>(id: string, suffix = "", init?: RequestInit): Promise<T> {
  const response = await fetch(`/api/client-profiles/${encodeURIComponent(id)}/document-draft${suffix}`, {
    credentials: "include", cache: "no-store", ...init,
  });
  if (!response.ok) {
    const body = await response.json().catch(() => ({})) as { error?: string; message?: string };
    throw new Error(body.error ?? body.message ?? `Document draft request failed (${response.status})`);
  }
  return response.json() as Promise<T>;
}

export function ClientDocumentDraft({ id, profileVersion, disabled, onApplied, onApplyingChange, careDetailsOnly = false, careDetailsRevision, focusedSection }: {
  id: string; profileVersion: number; disabled: boolean; onApplied: (profile: Client) => void;
  onApplyingChange: (applying: boolean) => void;
  careDetailsOnly?: boolean;
  careDetailsRevision?: string;
  focusedSection?: string;
}) {
  const qc = useQueryClient();
  const [draftState, setDraftState] = useState<{ id: string; value: ClientDocumentDraft } | null>(null);
  const draft = draftState?.id === id ? draftState.value : null;
  const [chosen, setChosen] = useState<string[]>([]);
  const [acknowledged, setAcknowledged] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const lastVersion = useRef<number | null>(null);
  const requestSequence = useRef(0);
  const activeId = useRef(id);
  activeId.current = id;
  const pendingRef = useRef(false);
  const lastCareRevision = useRef(careDetailsRevision);
  // Consent/retry requests can wait for an AI pass. They only lock this panel;
  // only approval writes profile text and must lock the manual profile editor.
  function markPending(next: boolean) { pendingRef.current = next; setPending(next); }

  const refresh = useCallback(async () => {
    if (pendingRef.current) return;
    const sequence = ++requestSequence.current;
    try {
      const next = await request<ClientDocumentDraft>(id);
      if (sequence !== requestSequence.current || activeId.current !== id) return;
      setDraftState({ id, value: next });
      setError("");
      if (lastVersion.current !== next.version || next.status !== "ready") {
        setChosen([]);
        lastVersion.current = next.version;
      }
    } catch (e) {
      if (sequence !== requestSequence.current || activeId.current !== id) return;
      // In particular, a revoked manager session must not leave a previously ready proposal actionable.
      setDraftState(null);
      setChosen([]);
      setError(errorMessage(e, "Could not refresh document draft status."));
    }
  }, [id]);
  useEffect(() => {
    setDraftState(null); setError(""); setChosen([]); setAcknowledged(false); lastVersion.current = null;
    markPending(false);
    onApplyingChange(false);
    void refresh();
    return () => { requestSequence.current++; onApplyingChange(false); };
  }, [refresh, onApplyingChange]);
  useEffect(() => {
    // A manual save advances the profile independently of draft generation.
    // Never retain section approval selections for the previous profile version.
    setChosen([]);
  }, [profileVersion, careDetailsRevision]);
  useEffect(() => {
    if (lastCareRevision.current === careDetailsRevision) return;
    lastCareRevision.current = careDetailsRevision;
    // Manual or external care-detail changes participate in the proposal
    // fingerprint even when the linked profile's numeric version is unchanged.
    if (!pendingRef.current) { setDraftState(null); void refresh(); }
  }, [careDetailsRevision, refresh]);
  useEffect(() => {
    if (!draft?.enabled) return;
    const delay = draft.status === "pending" || draft.status === "running"
      ? Math.max(1000, draft.retryAfterMs ?? 5000) : 15000;
    const timer = window.setTimeout(() => { void refresh(); }, delay);
    return () => window.clearTimeout(timer);
  }, [draft, refresh]);

  async function changeConsent(enabled: boolean) {
    if (!draft || disabled || pending) return;
    const sequence = ++requestSequence.current;
    markPending(true); setError("");
    try {
      const next = await request<ClientDocumentDraft>(id, "", {
        method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled, acknowledgeConfidentialAI: enabled && acknowledged, version: draft.version }),
      });
      if (sequence !== requestSequence.current || activeId.current !== id) return;
      setDraftState({ id, value: next }); setChosen([]); setAcknowledged(false);
      lastVersion.current = next.version;
    } catch (e) {
      if (sequence === requestSequence.current && activeId.current === id) {
        setDraftState(null); setChosen([]);
        setError(errorMessage(e, "Could not update document AI consent. Refresh and try again."));
      }
    } finally { if (sequence === requestSequence.current && activeId.current === id) markPending(false); }
  }

  async function approve() {
    if (!draft || disabled || pending || draft.status !== "ready" || draft.phase !== "complete" || draft.profileVersion !== profileVersion || !chosen.length) return;
    if (!window.confirm(`Apply ${chosen.length} reviewed suggestion${chosen.length === 1 ? "" : "s"} to this client's ${careDetailsOnly ? "staff-facing care details" : "profile"}? Existing text will remain and sourced additions will be recorded as a manager-approved profile revision. Unselected suggestions remain available. This does not mark the whole profile reviewed and is not clinical authorisation.`)) return;
    const sequence = ++requestSequence.current;
    markPending(true); onApplyingChange(true); setError("");
    try {
      const result = await request<{ draft: ClientDocumentDraft; profile: Client }>(id, "/approve", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ version: draft.version, profileVersion, sections: chosen }),
      });
      if (sequence !== requestSequence.current || activeId.current !== id) return;
      onApplied(result.profile);
      setDraftState({ id, value: result.draft }); setChosen([]); lastVersion.current = result.draft.version;
      void qc.invalidateQueries({ queryKey: getListClientProfileRevisionsQueryKey(id) });
    } catch (e) {
      if (sequence === requestSequence.current && activeId.current === id) {
        setDraftState(null); setChosen([]);
        setError(errorMessage(e, "Approval failed. Refresh and review the latest profile and documents."));
      }
    } finally {
      if (sequence === requestSequence.current && activeId.current === id) {
        markPending(false); onApplyingChange(false);
      }
    }
  }

  async function reject() {
    if (!draft || disabled || pending || !window.confirm("Reject these proposed changes? No care profile text will change. New document or profile changes can generate a new draft.")) return;
    const sequence = ++requestSequence.current;
    markPending(true); setError("");
    try {
      const next = await request<ClientDocumentDraft>(id, "/reject", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ version: draft.version }),
      });
      if (sequence !== requestSequence.current || activeId.current !== id) return;
      setDraftState({ id, value: next }); setChosen([]); lastVersion.current = next.version;
    } catch (e) {
      if (sequence === requestSequence.current && activeId.current === id) {
        setDraftState(null); setChosen([]);
        setError(errorMessage(e, "Could not reject this draft. Refresh and try again."));
      }
    } finally { if (sequence === requestSequence.current && activeId.current === id) markPending(false); }
  }

  async function retry() {
    if (!draft || disabled || pending || !["failed", "rejected"].includes(draft.status)) return;
    if (draft.status === "rejected" && !window.confirm("Generate a new private draft from all current documents? This sends the clean sources to AI again under your existing consent. Previously approved text remains unchanged; check for duplicate additions before approving anything.")) return;
    const sequence = ++requestSequence.current;
    markPending(true); setError("");
    try {
      const next = await request<ClientDocumentDraft>(id, "/retry", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ version: draft.version }),
      });
      if (sequence !== requestSequence.current || activeId.current !== id) return;
      setDraftState({ id, value: next }); setChosen([]); lastVersion.current = next.version;
    } catch (e) {
      if (sequence === requestSequence.current && activeId.current === id) {
        setDraftState(null); setChosen([]);
        setError(errorMessage(e, "Could not retry the draft. Check the document and try again."));
      }
    } finally { if (sequence === requestSequence.current && activeId.current === id) markPending(false); }
  }

  const current = draft?.status === "ready" && draft.phase === "complete" && draft.profileVersion === profileVersion;
  const staleProfile = draft?.status === "ready" && draft.profileVersion !== profileVersion;
  const suggestions = (draft?.suggestions.filter((item) => !careDetailsOnly || item.section in CARE_DETAIL_LABELS) ?? [])
    .sort((a, b) => Number(b.section === focusedSection) - Number(a.section === focusedSection));
  const sourceRefs = new Map(current ? draft.sourceRefs.map((s) => [s.ref, s.sha256]) : []);
  const citations = (refs: string[]) => (
    <ul className="mt-2 space-y-1 text-xs text-muted-foreground" aria-label="Source references">
      {refs.map((ref) => <li key={ref} className="break-all">Source: {ref}{sourceRefs.has(ref) ? ` · SHA-256 ${sourceRefs.get(ref)}` : " · verify in original documents"}</li>)}
    </ul>
  );

  return (
    <section id="client-document-draft" tabIndex={-1} className="scroll-mt-4 rounded-xl border bg-card p-4 shadow-sm" aria-labelledby="document-draft-title" data-testid="client-document-draft">
      <h2 id="document-draft-title" className="font-semibold">{careDetailsOnly ? "Cross-reference documents into Client details · manager only" : "AI document suggestions · manager only"}</h2>
      <p className="mt-2 text-xs text-muted-foreground">After a clean malware scan and explicit opt-in, AI prepares private suggestions from this client's original PDFs and explicitly linked care plans. If a care client is explicitly linked, suggestions can also target its eight staff-facing care details. Planned care is not proof that a visit or treatment happened. Check original documents, dates, missing information and conflicts before approving. Nothing is published or shown to carers until manager approval. KLOE cross-reference has a separate opt-in{careDetailsOnly ? " on the linked profile." : " below."}</p>
      {careDetailsOnly && <p className="mt-2 text-xs text-muted-foreground">Select and apply the care-detail suggestions here to update the eight fields above. Name, reference and review date are maintained manually; a document date is not automatically a review date. This panel shows only care-detail proposals, not the separate profile-section proposals.</p>}
      {!careDetailsOnly && focusedSection && <p className="mt-2 text-sm font-medium" data-testid="text-draft-focus">Generate or review {SECTION_DEFS.find((section) => section.key === focusedSection)?.label} suggestions here. Nothing is filled in automatically. Unsupported fields may have no suggestion.</p>}
      {current && careDetailsOnly && draft.suggestions.length > suggestions.length && <p className="mt-2 text-sm" data-testid="text-remaining-profile-proposals">
        {draft.suggestions.length - suggestions.length} profile suggestions are still available, including any About me or Care plan proposals. <Link href={`/client-profiles/${id}`} className="underline" data-testid="link-remaining-profile-proposals">Review profile suggestions</Link>
      </p>}
      {error && <p className="mt-2 text-sm text-destructive" role="alert">{error} <Button type="button" variant="link" size="sm" onClick={() => { setError(""); void refresh(); }}>Refresh</Button></p>}
      {!draft ? <p className="mt-3 text-sm text-muted-foreground">Loading document draft status…</p> : <>
        {!draft.enabled || draft.consentVersion < draft.requiredConsentVersion ? (
          <div className="mt-3 space-y-2">
            <label className="flex items-start gap-2 text-xs">
              <input type="checkbox" className="mt-0.5" checked={acknowledged} onChange={(e) => setAcknowledged(e.target.checked)} disabled={disabled || pending} />
               <span>I authorise confidential third-party AI processing of this client's clean original PDFs and explicitly linked care plans to prepare private suggestions for the care profile and, if linked, the eight care-client details. I understand that approved care-client details become visible to assigned carers. This is separate from document storage, sharing, and KLOE comparison consent.</span>
            </label>
            <Button type="button" size="sm" disabled={disabled || pending || !acknowledged} onClick={() => void changeConsent(true)}>Enable automatic drafts</Button>
          </div>
        ) : <Button type="button" size="sm" variant="outline" className="mt-3" disabled={disabled || pending} onClick={() => void changeConsent(false)}>Turn off automatic drafts</Button>}
        <p className="mt-3 text-xs font-medium" role="status">Status: {draft.status === "off" ? "Off — documents are not sent to AI"
          : draft.status === "pending" ? draft.totalPasses > 0 ? "Preparing private suggestions" : "Waiting for eligible documents and a clean scan"
          : draft.status === "running" ? draft.phase === "synthesizing" ? "Synthesizing private draft for review" : "Extracting source documents for private draft"
          : draft.status === "blocked" ? "Blocked — check document scans and extraction below"
          : draft.status === "stale" || staleProfile ? "Out of date — profile or document changed; do not apply"
          : draft.status === "failed" ? "Draft failed — no suggestions were applied"
          : draft.status === "rejected" ? "No pending proposal — the previous draft was approved or rejected. New document or profile changes can generate another."
          : "Ready for manager review"}</p>
        {draft.totalPasses > 0 && (draft.status === "pending" || draft.status === "running" || draft.status === "failed") && (
          <p className="mt-1 text-xs text-muted-foreground" role="status">
            Draft progress: {draft.completedPasses} of {draft.totalPasses} passes completed
            {draft.phase === "synthesizing" ? " · Final synthesis" : draft.phase === "extracting" ? " · Extracting sources" : ""}
            {draft.status === "failed" ? " · Completed passes are saved; retry to resume" : ""}
          </p>
        )}
        {draft.error && <p className="mt-1 text-xs text-destructive" role="alert">{draft.error}</p>}
        {draft.status === "blocked" && <p className="mt-1 text-xs">{careDetailsOnly ? "Check original PDFs on the linked profile or Care plan versions below; retry any failed scan." : "Check Original source documents below; retry any failed scan."} Quarantined documents must not be used as evidence.</p>}
        {draft.status === "failed" && <Button type="button" size="sm" variant="outline" className="mt-2" disabled={disabled || pending} onClick={() => void retry()}>Retry draft generation</Button>}
        {draft.status === "rejected" && <div className="mt-2">
          <p className="text-xs text-muted-foreground">You can also generate another private draft from the same current documents. Nothing is applied automatically.</p>
          <Button type="button" size="sm" variant="outline" className="mt-2" disabled={disabled || pending} onClick={() => void retry()} data-testid="button-regenerate-document-draft">Generate new suggestions</Button>
        </div>}
        {current && <>
          {draft.flags.length > 0 && <div className="mt-4 rounded-lg border border-amber-300 bg-amber-50 p-3">
            <h3 className="text-sm font-medium">Missing, conflicting or uncertain information</h3>
            <ul className="mt-2 space-y-3">{draft.flags.map((flag, i) => <li key={i} className="text-xs">
              <strong className="capitalize">{flag.kind}: </strong>{flag.text}{citations(flag.sourceRefs)}
            </li>)}</ul>
          </div>}
          <h3 className="mt-4 text-sm font-medium">Choose each section you have checked against its sources</h3>
          {!suggestions.length ? <p className="mt-2 text-xs text-muted-foreground">No {careDetailsOnly ? "care-detail " : ""}section changes suggested. This does not mean care was delivered or the record is complete.</p>
            : <ul className="mt-2 space-y-3">{suggestions.map((item, i) => {
               const label = SECTION_DEFS.find((section) => section.key === item.section)?.label ?? CARE_DETAIL_LABELS[item.section] ?? item.section;
               return <li key={`${item.section}-${i}`} className={`rounded-lg border p-3${item.section === focusedSection ? " border-primary bg-primary/5" : ""}`}>
                <label className="flex items-start gap-2 text-sm font-medium">
                  <input type="checkbox" className="mt-1" checked={chosen.includes(item.section)}
                    disabled={disabled || pending}
                    onChange={(e) => setChosen((prev) => e.target.checked ? [...new Set([...prev, item.section])] : prev.filter((v) => v !== item.section))} />
                   Approve {label}{item.section in CARE_DETAIL_LABELS ? " (staff-facing care details)" : " (care profile)"}
                </label>
                <p className="mt-2 whitespace-pre-wrap text-xs">{item.text}</p>
                {citations(item.sourceRefs)}
              </li>;
            })}</ul>}
          <div className="mt-3 flex flex-wrap gap-2">
            <Button type="button" size="sm" disabled={disabled || pending || !chosen.length} onClick={() => void approve()} data-testid="button-approve-document-draft">Apply {chosen.length} selected section{chosen.length === 1 ? "" : "s"}</Button>
            <Button type="button" size="sm" variant="outline" disabled={disabled || pending} onClick={() => void reject()}>Reject this draft</Button>
          </div>
        </>}
        {disabled && <p className="mt-2 text-xs text-amber-800">Save or discard unsaved {careDetailsOnly ? "client details" : "profile"} edits and resolve any version conflict before changing consent or approving suggestions.</p>}
        <Button type="button" size="sm" variant="ghost" className="mt-2" onClick={() => { setError(""); void refresh(); }} disabled={pending}>Refresh draft status</Button>
      </>}
    </section>
  );
}