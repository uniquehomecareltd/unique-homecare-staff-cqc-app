import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import { getListEvidenceQueryKey, useCreateServiceReviewEvidenceDraft } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { useFeatures } from "@/hooks/use-features";
import type { ServiceReview as Review } from "@workspace/api-client-react";

async function request(path = "", init?: RequestInit): Promise<Review> {
  const response = await fetch(`/api/service-review${path}`, { credentials: "include",
    cache: "no-store", ...init });
  if (!response.ok) {
    const data = await response.json().catch(() => ({})) as { error?: string };
    throw new Error(data.error ?? `Review failed (${response.status}).`);
  }
  return response.json() as Promise<Review>;
}

export default function ServiceReview() {
  const features = useFeatures();
  const [data, setData] = useState<Review | null>(null);
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [scanning, setScanning] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [draft, setDraft] = useState<{ findingIndex: number; kloeCode: string } | null>(null);
  const [draftTitle, setDraftTitle] = useState("");
  const [draftDescription, setDraftDescription] = useState("");
  const inFlight = useRef(false);
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const createEvidenceDraft = useCreateServiceReviewEvidenceDraft();
  const [polling, setPolling] = useState(false);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const refresh = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true; setPolling(true);
    try { setData(await request()); setError(""); }
    catch (e) { setError((e as Error).message); }
    finally { inFlight.current = false; setPolling(false); }
  }, []);
  useEffect(() => {
    let cancelled = false;
    let timer: number;
    async function poll() {
      if (document.visibilityState === "visible") await refresh();
      if (!cancelled) timer = window.setTimeout(() => void poll(), 8000);
    }
    function onVisibilityChange() {
      if (document.visibilityState === "visible") void refresh();
    }
    document.addEventListener("visibilitychange", onVisibilityChange);
    void poll();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [refresh]);
  async function act(path: string, body?: object) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true); setError("");
    try {
      setData(await request(path, { method: path === "/retry" ? "POST" : "PUT",
        ...(body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}) }));
      setConsent(false);
    } catch (e) {
      setError((e as Error).message);
      // Refresh version and cooldown after a rejected/stale retry. A GET does
      // not replay a failed call, even after the cooldown has elapsed.
      try { setData(await request()); } catch { /* Keep the actionable error. */ }
    }
    finally { inFlight.current = false; setBusy(false); }
  }
  async function scan(ref: string) {
    if (inFlight.current) return;
    inFlight.current = true;
    setScanning(ref); setError("");
    try {
      const response = await fetch(`/api/service-review/scan/${encodeURIComponent(ref)}`,
        { method: "POST", credentials: "include" });
      if (!response.ok) {
        const data = await response.json().catch(() => ({})) as { error?: string };
        throw new Error(data.error || `File scan failed (${response.status}).`);
      }
      setData(await request());
    } catch (e) { setError((e as Error).message); }
    finally { inFlight.current = false; setScanning(null); }
  }
  function startEvidenceDraft(finding: NonNullable<Review["findings"]>[number], kloeCode: string) {
    const index = data?.findings.indexOf(finding) ?? -1;
    if (index < 0) return;
    const sourceLines = finding.sourceRefs.flatMap(ref => {
      const source = sourceMap.get(ref);
      return source ? [`- ${source.label} (${ref})`] : [];
    });
    setDraft({ findingIndex: index, kloeCode });
    setDraftTitle(`${kloeCode} evidence link: ${finding.summary.slice(0, 120)}`);
    setDraftDescription(`Manager draft — verify the source records before saving.\n\n${finding.summary}\n\nSource records:\n${sourceLines.join("\n")}`);
  }
  async function saveEvidenceDraft() {
    if (!data?.current || !data.fingerprint || !draft || inFlight.current) return;
    inFlight.current = true; setBusy(true); setError("");
    try {
      await createEvidenceDraft.mutateAsync({ data: { fingerprint: data.fingerprint,
        findingIndex: draft.findingIndex, title: draftTitle, description: draftDescription } });
      setDraft(null);
      await queryClient.invalidateQueries({ queryKey: getListEvidenceQueryKey() });
      setData(await request());
      toast({ title: "Evidence link saved", description: "The new record does not sign off a rating or KLOE. The review now needs to compare the updated evidence." });
    } catch (e) { setError((e as Error).message); }
    finally { inFlight.current = false; setBusy(false); }
  }
  const sourceMap = new Map(data?.included.map(s => [s.ref, s]) ?? []);
  const coolingDown = !!data?.retryAvailableAt && new Date(data.retryAvailableAt).getTime() > now;
  return <main className="mx-auto max-w-5xl space-y-6 p-6">
    <header><h1 className="text-2xl font-bold">Whole-service evidence review</h1>
      <p className="text-sm text-muted-foreground">Manager-only, source-cited draft. No CQC rating,
        self-assessment answer, action status or care record is changed by this review.</p></header>
    {error && <p role="alert" className="text-destructive">{error}</p>}
    {!features.ai && (
      <p className="rounded-xl border p-5 text-sm text-muted-foreground">
        AI review is switched off. You can still read KLOEs, evidence, and documents without it.
      </p>
    )}
    {!data && !error && features.ai && <p>Loading evidence inventory…</p>}
    {features.ai && data && <>
      <section className="rounded-xl border p-5 space-y-3">
        <h2 className="font-semibold">Confidential AI processing consent</h2>
        <p className="text-sm">With manager approval, this sends service KLOEs, questions, self-assessments
          and answers, evidence-library descriptions, action plans, improvements, feedback narratives
          and actions, audit logs and monthly audit checks/actions, visit spot checks/actions,
          submitted family surveys, responsive-care records,
          and extracted text from clean-scanned uploaded documents, assessment attachments and
          clean-scanned client PDFs and the latest clean-scanned care plans explicitly linked to
          manager-reviewed profiles to OpenAI through Replit AI Integrations. For reviewed profiles,
          only the About Me, Care Plan and Daily Routines sections are included; names, dates of birth,
          contact details, health/medication, safeguarding and private review notes are excluded.
          Staff development is limited to aggregate ratings by section for completed supervision,
          appraisal and management surveys, and only where at least five surveys contribute. Individual
          staff records, wellbeing and return-to-work surveys, answers and free text are excluded.
          Other source narratives may identify clients. Credentials, private manager notes,
          survey respondent names/tokens or unscanned files are not sent.
          This is separate from client-specific consent.
          Check your organisation’s lawful basis before enabling. AI use consumes credits.</p>
        {!data.enabled || data.consentVersion !== data.requiredConsentVersion ? <>
          <label className="flex gap-2 text-sm"><input type="checkbox" checked={consent}
            onChange={e => setConsent(e.target.checked)} />I authorise this whole-service external AI review
            with the sources and exclusions described above.</label>
          <Button disabled={!consent || busy || polling || !!scanning} onClick={() => void act("", {
            enabled: true, acknowledged: true, version: data.version })}>Enable and review</Button>
        </> : <div className="flex gap-3 items-center">
          <Button disabled={busy || polling || !!scanning || coolingDown || ["pending", "running"].includes(data.status)}
            onClick={() => void act("/retry", { version: data.version })}>
            {coolingDown ? "Retry available after cooldown" : data.status === "failed" ? "Retry unfinished pass" : "Review current evidence again"}</Button>
          <Button variant="outline" disabled={busy || polling || !!scanning} onClick={() => void act("", {
            enabled: false, acknowledged: false, version: data.version })}>Disable AI review</Button>
        </div>}
        <p className="text-sm" role="status">{busy ? "Processing…" :
          data.current ? `Current review completed ${new Date(data.completedAt!).toLocaleString()}.` :
          data.status === "failed" ? `Review paused after ${data.progress ?? 0} saved passes. Retry resumes saved work if sources and consent are unchanged. No partial findings were published.` :
          data.status === "pending" || data.status === "running" ?
            `Review in progress: ${data.evidenceCompleted} of ${data.evidencePasses} evidence passes saved; ${data.synthesisCompleted} synthesis passes saved. ${data.totalPasses === null ? "Synthesis total is determined as notes are combined." : `${data.progress ?? 0} of ${data.totalPasses} total passes saved.`} Runs in the background on the server — you can leave this page or close the tab.` :
          data.status === "needs_consent" ? "Paused until consent is renewed." :
          "No current completed comparison."}</p>
        {data.error && <p className="text-destructive text-sm" role="alert">{data.error}</p>}
        {data.status === "failed" && <p className="text-sm">
          {data.retryAvailableAt ? coolingDown
            ? `This unfinished pass reached its three-attempt limit. Retry becomes available ${new Date(data.retryAvailableAt).toLocaleString()}.`
            : "The cooldown has ended. You can explicitly retry the unfinished pass with a new three-attempt window."
            : "You can explicitly retry the unfinished pass."}
          {" "}Saved evidence and synthesis passes are retained while sources and consent remain valid.
          Nothing retries automatically. A previous call may have been processed even if its result was not received;
          retrying sends this unfinished step again and may use additional AI credits.
        </p>}
      </section>
      <section className="rounded-xl border p-5 space-y-3">
        <h2 className="font-semibold">Evidence inventory</h2>
        <p className="text-sm">{data.inventory.length} eligible records; {data.excluded.length} excluded sources.
          {data.excluded.length > 0 && " This is not a complete comparison of all records: excluded sources were not sent."}
          {" "}Selection alone is not evidence that a comparison succeeded.</p>
        <details><summary className="cursor-pointer text-sm">Eligible sources ({data.inventory.length})</summary>
          <ul className="max-h-64 overflow-auto space-y-1 text-sm">{data.inventory.map(s =>
            <li key={s.ref}><Link href={s.href} className="text-primary underline">{s.label}</Link>
              {" · "}{s.ref}{data.current && sourceMap.has(s.ref) ? " · compared" : ""}</li>)}</ul></details>
        <details open={data.excluded.length > 0}><summary className="cursor-pointer text-sm">
          Excluded sources ({data.excluded.length})</summary>
          <ul className="max-h-64 overflow-auto text-sm space-y-2">{data.excluded.map((x, i) =>
            <li key={i}>{x.label}: {x.reason} {x.ref && <Button size="sm" variant="outline"
              disabled={!!scanning || busy || polling} onClick={() => void scan(x.ref!)}>
              {scanning === x.ref ? "Scanning…" : "Scan for review"}</Button>}</li>)}</ul></details>
      </section>
      {data.current && <section className="rounded-xl border p-5 space-y-4">
        <h2 className="font-semibold">Evidence &amp; Gap Report · manager review, not a CQC rating</h2>
        <p className="text-sm">Compared {data.included.length} individually hashed sources across
          {` ${data.kloeReport.length} KLOEs`}. Each finding links to its cited source record. “No finding”
          means only that this review produced no supported observation; it is not a pass, proof of
          compliance, or proof that care was not delivered. Verify the originals before changing a rating
          or action.</p>
        <div className="space-y-3">
          {data.kloeReport.map(kloe => {
            const buckets = [
              ["Evidence already present", kloe.findings.filter(f => f.type === "supported")],
              ["Strengths toward Outstanding", kloe.findings.filter(f => f.type === "strength_toward_outstanding")],
              ["Open actions", kloe.findings.filter(f => f.type === "open_action")],
              ["Evidence gaps", kloe.findings.filter(f => f.type === "missing_evidence")],
              ["Check against the source", kloe.findings.filter(f => f.type === "possible_discrepancy")],
            ] as const;
            return <details key={kloe.kloeId} className="rounded-lg border p-4" open={data.kloeReport.length <= 5}
              data-testid={`card-kloe-report-${kloe.kloeId}`}>
              <summary className="cursor-pointer font-medium" data-testid={`summary-kloe-${kloe.kloeId}`}>
                <span className="font-mono mr-2">{kloe.code}</span>{kloe.title}
                <span className="ml-2 text-sm text-muted-foreground">Saved rating: {kloe.rating || "Not rated"} · {kloe.questionCount} criteria</span>
              </summary>
              <div className="mt-3 space-y-4">
                {buckets.map(([label, findings]) => findings.length > 0 && <div key={label}>
                  <h3 className="text-sm font-semibold">{label}</h3><ul className="mt-2 space-y-3">
                    {findings.map(f => <li className="rounded border p-3 text-sm" key={`${f.type}-${data.findings.indexOf(f)}`}>
                      <p>{f.summary}</p>
                      <div className="flex flex-wrap gap-2 mt-2">{f.sourceRefs.map(ref => {
                        const source = sourceMap.get(ref);
                        return source ? <Link key={ref} href={source.href} className="text-primary underline"
                          data-testid={`link-review-source-${ref}`} title={`SHA-256 ${source.hash}`}>
                          {source.label} ({ref})</Link> : null;
                      })}</div>
                      {f.type !== "missing_evidence" && <Button className="mt-3" size="sm" variant="outline"
                        disabled={busy || polling || !data.fingerprint}
                        data-testid={`button-draft-evidence-${kloe.kloeId}-${data.findings.indexOf(f)}`}
                        onClick={() => startEvidenceDraft(f, kloe.code)}>Draft evidence link</Button>}
                    </li>)}</ul>
                </div>)}
                {!kloe.findings.length && <p className="text-sm text-muted-foreground">
                  No source-cited finding for this KLOE. This is not evidence of compliance or non-compliance.
                </p>}
              </div>
            </details>;
          })}
        </div>
        {!!data.generalFindings.length && <div>
          <h3 className="font-semibold">Across the service</h3>
          {data.generalFindings.map((f, i) => <p key={`${f.type}-${i}`} className="mt-2 rounded border p-3 text-sm">{f.summary}</p>)}
        </div>}
        {draft && <Dialog open onOpenChange={open => { if (!open) setDraft(null); }}>
          <DialogContent className="max-w-2xl">
            <DialogHeader><DialogTitle>Draft evidence link for {draft.kloeCode}</DialogTitle>
              <DialogDescription>This editable draft is not saved yet. Saving creates a manager-confirmed evidence record; it does not approve a CQC rating or sign off the KLOE.</DialogDescription></DialogHeader>
            <div className="space-y-3">
              <div className="space-y-1.5"><Label htmlFor="service-evidence-title">Title</Label>
              <Input id="service-evidence-title" data-testid="input-service-evidence-title" maxLength={200}
                value={draftTitle} onChange={e => setDraftTitle(e.target.value)} /></div>
              <div className="space-y-1.5"><Label htmlFor="service-evidence-description">Description and source references</Label>
                <Textarea id="service-evidence-description" data-testid="input-service-evidence-description"
                  rows={9} maxLength={5000} value={draftDescription}
                  onChange={e => setDraftDescription(e.target.value)} /></div>
            </div>
            <DialogFooter>
              <Button variant="outline" data-testid="button-cancel-evidence-draft" disabled={busy}
                onClick={() => setDraft(null)}>Cancel</Button>
              <Button data-testid="button-save-evidence-draft" disabled={busy || !draftTitle.trim() || !data.fingerprint}
                onClick={() => void saveEvidenceDraft()}>
                {busy ? "Saving…" : "Save evidence link"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>}
      </section>}
    </>}
  </main>;
}