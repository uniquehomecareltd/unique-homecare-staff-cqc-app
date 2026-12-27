import { cn } from "@/lib/utils";
import type { HealthAnswerResponse, HealthFormSummaryStatus } from "@workspace/api-client-react";

export function errorStatus(err: unknown): number | undefined {
  return typeof err === "object" && err && "status" in err ? Number((err as { status: unknown }).status) : undefined;
}

export function errorMessage(err: unknown, fallback: string): string {
  if (typeof err === "object" && err && "data" in err) {
    const d = (err as { data?: unknown }).data;
    if (d && typeof d === "object" && "error" in d && typeof (d as { error: unknown }).error === "string") return (d as { error: string }).error;
  }
  return fallback;
}

export function formatDate(v: string | null | undefined) {
  if (!v) return "No due date";
  const d = new Date(v);
  return isNaN(d.getTime()) ? v : d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

export const RESPONSE_LABELS: Record<HealthAnswerResponse, string> = {
  yes: "Yes",
  no: "No",
  discuss: "I'd like to discuss",
  prefer_not_to_say: "Prefer not to say",
};

const STATUS_STYLE: Record<HealthFormSummaryStatus, { label: string; cls: string }> = {
  assigned: { label: "Not started", cls: "bg-amber-50 text-amber-800 border-amber-200" },
  draft: { label: "Draft saved", cls: "bg-sky-50 text-sky-800 border-sky-200" },
  submitted: { label: "Submitted", cls: "bg-emerald-50 text-emerald-800 border-emerald-200" },
  cancelled: { label: "Cancelled", cls: "bg-muted text-muted-foreground border-border" },
};

export function StatusPill({ status, testId }: { status: HealthFormSummaryStatus; testId?: string }) {
  const s = STATUS_STYLE[status];
  return <span data-testid={testId} className={cn("inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium whitespace-nowrap", s.cls)}>{s.label}</span>;
}

export function PrivacyPoints({ notice }: { notice?: string }) {
  return <div className="rounded-lg border border-sky-200 bg-sky-50/60 p-4 text-sm space-y-2" data-testid="text-privacy-notice">
    {notice && <p className="text-foreground">{notice}</p>}
    <ul className="list-disc pl-5 space-y-1 text-muted-foreground">
      <li>Your answers are not processed by AI.</li>
      <li>This is not a fitness-to-work assessment. It helps us offer reasonable support.</li>
      <li>You can choose "Prefer not to say" for any question.</li>
      <li>This form is not monitored urgently. If you need help now, speak to your manager, your GP or NHS 111.</li>
      <li>"Submitted" means you sent the form. It does not mean a manager has verified anything.</li>
    </ul>
  </div>;
}
