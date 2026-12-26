import { useEffect, useRef, useState } from "react";
import {
  usePreviewPortalEmail, useSendPortalEmail,
  type PortalEmailDelivery, type PortalEmailPreview, type PortalEmailTargetKind,
} from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Skeleton } from "@/components/ui/skeleton";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { errorMessage, errorStatus } from "./shared";

const STATUS: Record<string, { label: string; cls: string }> = {
  sending: { label: "Sending", cls: "bg-amber-50 text-amber-800 border-amber-200" },
  sent: { label: "Accepted for delivery", cls: "bg-emerald-50 text-emerald-800 border-emerald-200" },
  rejected: { label: "Not sent", cls: "bg-rose-50 text-rose-800 border-rose-200" },
  retry_needed: { label: "Outcome unknown", cls: "bg-amber-50 text-amber-900 border-amber-300" },
};

function DeliveryStatus({ d }: { d: PortalEmailDelivery }) {
  const s = STATUS[d.status] ?? { label: d.status, cls: "bg-muted border-border" };
  return <span className={cn("inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium whitespace-nowrap", s.cls)} data-testid={`status-email-${d.id}`}>{s.label}</span>;
}

/**
 * Manager-approved email. Shows the exact recipient and message before sending.
 * The request id survives retries so a lost response can never send twice.
 */
export function EmailDialog({ kind, targetId, title, onClose, onSent }: {
  kind: PortalEmailTargetKind; targetId: number; title: string; onClose: () => void; onSent?: () => void;
}) {
  const previewMut = usePreviewPortalEmail();
  const sendMut = useSendPortalEmail();
  const [preview, setPreview] = useState<PortalEmailPreview | null>(null);
  const [loadError, setLoadError] = useState("");
  const [checked, setChecked] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<PortalEmailDelivery | null>(null);
  const requestId = useRef<string>(crypto.randomUUID());
  const busy = sendMut.isPending;

  async function load() {
    setLoadError("");
    try { setPreview(await previewMut.mutateAsync({ data: { kind, targetId } })); }
    catch (e) { setLoadError(errorMessage(e, "Could not prepare the email preview.")); }
  }
  useEffect(() => { void load(); }, [kind, targetId]); // eslint-disable-line react-hooks/exhaustive-deps

  async function send(id: string, digest: string) {
    setError("");
    try {
      const d = await sendMut.mutateAsync({ data: { requestId: id, kind, targetId, previewDigest: digest } });
      setResult(d);
      // Keep the id while the outcome is unknown so "Retry" reuses it; otherwise the intent is settled.
      if (d.status !== "retry_needed" && id === requestId.current) requestId.current = crypto.randomUUID();
      if (d.status === "sent") onSent?.();
      void load();
    } catch (e) {
      const s = errorStatus(e);
      if (s && s >= 400 && s < 500 && s !== 408 && s !== 429 && id === requestId.current) requestId.current = crypto.randomUUID();
      setError(errorMessage(e, "The server did not confirm this request. Retry — it will not send a second email."));
      if (s === 409) void load();
    }
  }

  const retryable = preview?.deliveries.find((d) => d.canRetry);
  return <Dialog open onOpenChange={(o) => { if (!o && !busy) onClose(); }}>
    <DialogContent className="max-w-xl max-h-[90dvh] overflow-y-auto">
      <DialogHeader><DialogTitle>{title}</DialogTitle>
        <DialogDescription>Check the recipient and message. Nothing is sent until you confirm.</DialogDescription></DialogHeader>
      {!preview && !loadError && <div className="space-y-2" role="status" aria-label="Loading preview"><Skeleton className="h-5 w-2/3" /><Skeleton className="h-32 w-full" /></div>}
      {loadError && <p role="alert" className="text-sm text-destructive">{loadError}</p>}
      {preview && <div className="space-y-4 text-sm">
        {preview.deliveryMode === "test_recipients_only" && <p className="rounded-md border border-sky-200 bg-sky-50 p-3 text-xs text-sky-900" data-testid="text-email-test-mode">
          Development preview: emails go only to synthetic test addresses ending in @resend.dev. Real people can be emailed from the published app.</p>}
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
          <dt className="text-muted-foreground">To</dt><dd data-testid="text-email-recipient">{preview.recipientName} &lt;{preview.recipientEmail || "no email address"}&gt;</dd>
          {preview.subject && <><dt className="text-muted-foreground">Subject</dt><dd data-testid="text-email-subject">{preview.subject}</dd></>}
        </dl>
        {preview.text && <pre className="whitespace-pre-wrap break-words rounded-md border bg-muted/30 p-3 font-sans text-sm" data-testid="text-email-body">{preview.text}</pre>}
        {preview.replacesLink && <p className="text-xs text-muted-foreground">Sending creates a new private link for this email. Any link shared earlier stops working.</p>}
        {preview.blockedReason && <p role="alert" className="rounded-md border border-amber-200 bg-amber-50 p-3 text-amber-900" data-testid="text-email-blocked">{preview.blockedReason}</p>}
        {result && <div role="status" className="rounded-md border p-3 space-y-1" data-testid="text-email-result">
          <DeliveryStatus d={result} /><p>{result.detail}</p></div>}
        {preview.deliveries.length > 0 && <div className="space-y-2">
          <p className="text-xs font-medium text-muted-foreground">Recent emails</p>
          <ul className="divide-y rounded-md border">{preview.deliveries.map((d) => <li key={d.id} className="p-2.5 space-y-1">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs text-muted-foreground">{new Date(d.createdAt).toLocaleString("en-GB")} · {d.recipientEmail}{d.attempts > 1 ? ` · ${d.attempts} attempts` : ""}</span>
              <DeliveryStatus d={d} />
            </div>
            <p className="text-xs">{d.detail}</p>
          </li>)}</ul>
        </div>}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        {preview.canSend && <label className="flex gap-2 items-start">
          <Checkbox checked={checked} onCheckedChange={(v) => setChecked(v === true)} data-testid="checkbox-confirm-email" />
          <span>I have checked the recipient and message and want to send this email.</span></label>}
      </div>}
      <DialogFooter className="gap-2">
        <Button variant="outline" onClick={onClose} disabled={busy}>Close</Button>
        {retryable && !preview?.canSend && <Button disabled={busy} data-testid="button-retry-email"
          onClick={() => void send(retryable.id, retryable.previewDigest)}>{busy ? "Retrying…" : "Retry earlier email"}</Button>}
        {preview?.canSend && <Button disabled={!checked || busy} data-testid="button-send-email"
          onClick={() => void send(requestId.current, preview.previewDigest)}>{busy ? "Sending…" : error ? "Retry send" : "Send email"}</Button>}
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
