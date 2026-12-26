import { useCallback, useEffect, useRef, useState } from "react";
import { advanceCarePlanPreview, draftClientPlan, getCarePlanPreview, type CarePlanPreview as Preview } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { copyToClipboard } from "@/lib/utils";

async function boundedRequest<T>(milliseconds: number, run: (signal: AbortSignal) => Promise<T>) {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), milliseconds);
  try { return await run(controller.signal); }
  finally { window.clearTimeout(timer); }
}

export function CarePlanPreview({ clientId, planId, fields, onUse, disabled }: {
  clientId: number; planId: number; fields: { key: string; label: string }[];
  onUse?: (section: string, text: string) => void; disabled: boolean;
}) {
  const [question, setQuestion] = useState("");
  const [ack, setAck] = useState(false);
  const [job, setJob] = useState<Preview | null>(null);
  const [draft, setDraft] = useState("");
  const [section, setSection] = useState(fields[0].key);
  const [error, setError] = useState("");
  const [invalidated, setInvalidated] = useState(false);
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const alive = useRef(true);
  const inFlight = useRef(false);
  const editedQuestion = useRef(false);
  const delivered = useRef("");
  const accept = useCallback((value: Preview | null) => {
    if (!alive.current) return;
    setJob(value); setError(""); setInvalidated(false); setLoaded(true);
    if (value && !editedQuestion.current) setQuestion(value.question);
    if (value?.status === "ready" && delivered.current !== value.id) {
      delivered.current = value.id; setDraft(value.text ?? "");
    }
  }, []);
  const read = useCallback(async () => {
    if (!planId || inFlight.current) return;
    inFlight.current = true;
    try { accept((await boundedRequest(10_000, signal => getCarePlanPreview(clientId, { planId }, { credentials: "include", cache: "no-store", signal }))).preview); }
    catch (e) { if (alive.current) {
      setError((e as Error).message); setLoaded(true);
      setInvalidated((e as { data?: { code?: string } }).data?.code === "SOURCE_INVALIDATED");
    } }
    finally { inFlight.current = false; }
  }, [clientId, planId, accept]);
  useEffect(() => {
    alive.current = true;
    void read();
    const timer = window.setInterval(() => void read(), 5000);
    return () => { alive.current = false; window.clearInterval(timer); };
  }, [read]);
  const advance = useCallback(async (current: Preview, retry = false) => {
    if (inFlight.current || !ack) return;
    inFlight.current = true; setBusy(true);
    try {
      accept(await boundedRequest(30_000, signal => advanceCarePlanPreview(clientId, current.id, { acknowledged: true, completedSteps: current.completedSteps, retry }, { credentials: "include", signal })));
    } catch (e) { if (alive.current) {
      setError(`The request may have been interrupted. Check saved progress before retrying. ${(e as Error).message}`);
      setInvalidated((e as { data?: { code?: string } }).data?.code === "SOURCE_INVALIDATED");
    } }
    finally { inFlight.current = false; if (alive.current) setBusy(false); }
  }, [ack, clientId, accept]);
  useEffect(() => {
    if (job?.status !== "pending" || !ack || error || busy || question !== job.question) return;
    const timer = window.setTimeout(() => void advance(job), 250);
    return () => window.clearTimeout(timer);
  }, [job, ack, error, busy, advance, question]);
  async function start() {
    if (inFlight.current) return;
    inFlight.current = true; setBusy(true); setError(""); setInvalidated(false); setJob(null); setDraft("");
    try {
      const requestId = crypto.randomUUID();
      accept(await boundedRequest(10_000, signal => draftClientPlan(clientId, { planId, question, acknowledged: true, requestId }, { credentials: "include", signal })));
    } catch (e) { if (alive.current) setError(`Could not confirm preview creation. Check saved progress before generating again. ${(e as Error).message}`); }
    finally { inFlight.current = false; if (alive.current) setBusy(false); }
  }
  return <div className="space-y-3">
    <Label htmlFor="question">Question or brief notes</Label>
    <Textarea id="question" data-testid="input-preview-question" maxLength={1500} value={question} onChange={(e) => { editedQuestion.current = true; setQuestion(e.target.value); }} />
    <label className="flex items-start gap-2 text-sm"><input data-testid="checkbox-preview-consent" type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} />
      I understand confidential text from the selected plan and my notes will be sent to the AI provider for this draft.</label>
    <Button data-testid="button-generate-preview" disabled={busy || !loaded || !planId || !question.trim() || !ack ||
      (!!error && !invalidated) || (!error && !!job && job.status !== "ready" && question === job.question)}
      onClick={() => void start()}>Generate preview</Button>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    <Button data-testid="button-check-preview" variant="outline" disabled={busy || !planId} onClick={() => void read()}>Check saved progress</Button>
    {job && !error && <>
      <p data-testid="status-preview-progress" role="status" className="text-sm">Preview progress: {job.completedSteps} of {job.totalSteps} steps completed
        {job.status === "running" ? " · Processing one bounded step…" : job.status === "ready" ? " · Complete" : " · Completed steps saved"}</p>
      {job.status !== "ready" && !ack && <p className="text-sm">Acknowledge confidential processing to resume saved work.</p>}
      {job.question !== question && <p className="text-sm">Saved preview uses a different question. Generate a new preview for your edited question.</p>}
      {job.status === "retry_required" && <>
        <p role="alert" className="text-sm">The unfinished step did not complete reliably ({job.diagnostic ?? "INTERRUPTED"}). No partial draft is shown. Completed steps are preserved. Retrying may repeat confidential processing and charges for this unfinished step only.</p>
        <Button data-testid="button-retry-preview" disabled={busy || !ack || job.question !== question} onClick={() => void advance(job, true)}>Retry unfinished step</Button>
      </>}
      {job.status === "ready" && job.question === question && <div className="space-y-2 border-t pt-4">
        <p className="text-sm font-medium">Working draft · Source: {job.sourceFile} · {job.sourceDate}</p>
        <Textarea data-testid="input-preview-result" aria-label="Working draft" rows={10} value={draft} onChange={(e) => setDraft(e.target.value)} />
        <Button data-testid="button-copy-preview" variant="outline" onClick={() => void copyToClipboard(draft)}>Copy edited draft</Button>
        {onUse && <div className="flex flex-wrap gap-2 items-center">
          <Label htmlFor="draftSection">Use reviewed draft in</Label>
          <select id="draftSection" data-testid="select-preview-section" className="rounded border p-2" value={section} onChange={(e) => setSection(e.target.value)}>
            {fields.map((field) => <option key={field.key} value={field.key}>{field.label}</option>)}
          </select>
          <Button data-testid="button-use-preview" variant="outline" disabled={disabled} onClick={() => onUse(section, draft)}>Use reviewed draft in selected section (not saved)</Button>
        </div>}
      </div>}
    </>}
  </div>;
}