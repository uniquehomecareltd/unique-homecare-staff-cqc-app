import { useEffect, useId, useRef, useState } from "react";
import { customFetch } from "@workspace/api-client-react";
import { Loader2, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { useFeatures } from "@/hooks/use-features";

export interface NarrativeAssistProps {
  value: string;
  onApply: (text: string) => void;
  disabled?: boolean;
  maxLength?: number;
  label?: string;
  access?: { kind: "family" | "staff" | "wellbeing" | "questionnaire"; token: string };
}

type Undo = { before: string; after: string; observed: boolean };

export function NarrativeAssist({
  value,
  onApply,
  disabled = false,
  maxLength,
  label,
  access,
}: NarrativeAssistProps) {
  const features = useFeatures();
  const detailsId = useId();
  const previewId = useId();
  const [open, setOpen] = useState(false);
  const [details, setDetails] = useState("");
  const [draft, setDraft] = useState<string | null>(null);
  const [generated, setGenerated] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [sourceRevision, setSourceRevision] = useState(0);
  const [reviewedRevision, setReviewedRevision] = useState<number | null>(null);
  const [undo, setUndo] = useState<Undo | null>(null);
  const currentValue = useRef(value);
  const previousValue = useRef(value);
  const revision = useRef(0);
  const pendingRevision = useRef(0);
  const controller = useRef<AbortController | null>(null);
  const requestId = useRef(0);
  const detailsLength = details.trim().length;
  const validDetails = detailsLength >= 10 && detailsLength <= 4000;
  const requestedMaxLength = maxLength === undefined
    ? undefined
    : Math.min(4000, Math.max(50, Math.trunc(maxLength)));

  // A revision, rather than equality alone, detects edits that were later reverted.
  if (previousValue.current !== value) {
    revision.current += 1;
    previousValue.current = value;
  }
  currentValue.current = value;

  useEffect(() => {
    if (!undo) return;
    if (!undo.observed) {
      if (value === undo.after) setUndo({ ...undo, observed: true });
      else if (value !== undo.before) setUndo(null);
    } else if (value !== undo.after) setUndo(null);
  }, [value, undo]);

  useEffect(() => () => {
    controller.current?.abort();
    requestId.current += 1;
  }, []);

  const cancelRequest = () => {
    requestId.current += 1;
    controller.current?.abort();
    controller.current = null;
    setLoading(false);
  };

  const discard = () => {
    cancelRequest();
    setOpen(false);
    setDraft(null);
    setDetails("");
    setError("");
    setReviewedRevision(null);
  };

  useEffect(() => {
    if (disabled && open) discard();
  }, [disabled, open]);

  const openDialog = () => {
    setDetails(value);
    setDraft(null);
    setError("");
    setReviewedRevision(null);
    setOpen(true);
  };

  const generate = async () => {
    if (!validDetails || loading || disabled) return;
    cancelRequest();
    const id = requestId.current;
    const startedAt = revision.current;
    pendingRevision.current = startedAt;
    const abort = new AbortController();
    controller.current = abort;
    setLoading(true);
    setError("");
    setReviewedRevision(null);
    try {
      const result = await customFetch<{ text: string }>("/api/narrative-assist", {
        method: "POST",
        credentials: "include",
        responseType: "json",
        signal: abort.signal,
        body: JSON.stringify({ details: details.trim(), instruction: label, maxLength: requestedMaxLength, access }),
      });
      if (id !== requestId.current) return;
      if (typeof result?.text !== "string" || !result.text.trim()) {
        throw new Error("No draft was returned. Please try again.");
      }
      setGenerated(result.text);
      setDraft(result.text);
      setSourceRevision(startedAt);
    } catch (err) {
      if (id !== requestId.current || abort.signal.aborted) return;
      setError(err instanceof Error ? err.message : "Could not generate a draft. Please try again.");
    } finally {
      if (id === requestId.current) {
        controller.current = null;
        setLoading(false);
      }
    }
  };

  const changedSinceGeneration = draft !== null && revision.current !== sourceRevision;
  const needsReview = changedSinceGeneration && reviewedRevision !== revision.current;
  const tooLong = draft !== null && maxLength !== undefined && draft.length > maxLength;

  const apply = () => {
    if (disabled || draft === null || !draft.trim() || loading || tooLong || needsReview) return;
    const before = currentValue.current;
    setUndo(before === draft ? null : { before, after: draft, observed: false });
    onApply(draft);
    discard();
  };

  if (disabled || !features.ai) return null;

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="outline" size="sm" onClick={openDialog}>
          <Sparkles aria-hidden="true" /> Help me write
        </Button>
        {undo?.observed && value === undo.after && (
          <Button type="button" variant="ghost" size="sm" onClick={() => {
            if (currentValue.current !== undo.after) return;
            setUndo(null);
            onApply(undo.before);
          }}>
            Undo last wording
          </Button>
        )}
      </div>
      <Dialog open={open} onOpenChange={(next) => { if (!next) discard(); }}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>Help me write{label ? `: ${label}` : ""}</DialogTitle>
            <DialogDescription>
              Write brief, non-identifying details below. Only these details and the field label, not
              other form fields, are sent to AI when you select Generate draft. Survey access is checked
              by the app only and is not sent to AI. Remove names, identifiers and confidential care
              details before generating. AI wording may be inaccurate: check every fact before using it.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <label htmlFor={detailsId} className="text-sm font-medium">Details to send to AI</label>
            <Textarea
              id={detailsId}
              rows={5}
              value={details}
              onChange={(event) => setDetails(event.target.value)}
              maxLength={4000}
              placeholder="Add a few non-identifying points you want to express…"
              aria-describedby={`${detailsId}-hint`}
            />
            <p id={`${detailsId}-hint`} className="text-xs text-muted-foreground">
              Your current field text is copied here for your review, not sent automatically.
              Edit or remove anything private before generating. Use 10–4000 characters after
              trimming spaces ({detailsLength}/4000).
            </p>
            {!validDetails && (
              <p className="text-xs text-muted-foreground">
                {detailsLength < 10
                  ? "Add at least 10 characters of details to generate a draft."
                  : "Shorten the details to 4000 characters or fewer to generate a draft."}
              </p>
            )}
          </div>
          {draft !== null && (
            <div className="space-y-2">
              <label htmlFor={previewId} className="text-sm font-medium">Suggested wording — edit before using</label>
              <Textarea
                id={previewId}
                rows={6}
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                aria-describedby={`${previewId}-hint`}
              />
              <p id={`${previewId}-hint`} className="text-xs text-muted-foreground">
                Review all facts. Using wording only changes this field; it does not save or submit the form.
                {maxLength !== undefined && ` ${draft.length}/${maxLength} characters.`}
              </p>
              {tooLong && <p role="alert" className="text-sm text-destructive">Shorten the draft to {maxLength} characters or fewer before using it.</p>}
              {changedSinceGeneration && (
                <div role="alert" className="rounded-md border border-amber-400/60 bg-amber-50 p-3 text-sm text-amber-950">
                  The original field changed since generation. Review the current field and this draft
                  before replacing the current text.
                  {needsReview && (
                    <Button type="button" variant="outline" size="sm" className="mt-2 block"
                      onClick={() => setReviewedRevision(revision.current)}>
                      I reviewed both — allow replacement
                    </Button>
                  )}
                </div>
              )}
            </div>
          )}
          {loading && <p role="status" className="flex items-center gap-2 text-sm"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Generating draft…</p>}
          {loading && revision.current !== pendingRevision.current && (
            <p role="alert" className="text-sm text-amber-800">
              The original field changed while generating. Review both versions before using the draft.
            </p>
          )}
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <DialogFooter className="flex-wrap gap-2 sm:space-x-0">
            <Button type="button" variant="outline" onClick={discard}>Discard</Button>
            {draft !== null && (
              <Button type="button" variant="outline" disabled={loading || draft === generated}
                onClick={() => setDraft(generated)}>Reset draft</Button>
            )}
            <Button type="button" variant="secondary" disabled={loading || !validDetails} onClick={generate}>
              {draft === null ? "Generate draft" : "Generate again"}
            </Button>
            {draft !== null && (
              <Button type="button" disabled={loading || !draft.trim() || tooLong || needsReview} onClick={apply}>
                Use wording
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}