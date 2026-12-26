import type { ClientSections } from "@workspace/api-client-react";

export type SectionKey = keyof ClientSections;

export const SECTION_DEFS: { key: SectionKey; label: string; hint: string }[] = [
  { key: "atAGlance", label: "At a glance", hint: "The few things every carer should know before walking in." },
  { key: "aboutMe", label: "About me", hint: "Life story, what matters, how they like to be spoken to." },
  { key: "carePlan", label: "Care plan", hint: "Agreed outcomes, visit tasks and support needs." },
  { key: "dailyRoutines", label: "Daily routines", hint: "Morning, meals, personal care and evening preferences." },
  { key: "healthMedication", label: "Health & medication", hint: "Conditions, allergies and medication support as documented." },
  { key: "risksSafeguarding", label: "Risks & safeguarding", hint: "Risk assessments, mitigations and safeguarding notes." },
  { key: "contacts", label: "Contacts", hint: "Family, GP, pharmacy and professionals involved." },
  { key: "documentsReviews", label: "Documents & reviews", hint: "Review dates and references to source documents." },
];

export const SECTION_MAX = 20000;

export const STATUS_META = {
  draft: { label: "Draft — unverified", short: "Draft", cls: "bg-amber-50 text-amber-800 border-amber-200" },
  reviewed: { label: "Reviewed by manager", short: "Reviewed", cls: "bg-primary/10 text-primary border-primary/20" },
  archived: { label: "Archived", short: "Archived", cls: "bg-muted text-muted-foreground border-border" },
} as const;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Parse a YYYY-MM-DD string without any timezone conversion. */
function parts(date: string | null | undefined) {
  if (!date) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(date);
  if (!m) return null;
  return { y: Number(m[1]), mo: Number(m[2]), d: Number(m[3]) };
}

export function formatDateOnly(date: string | null | undefined): string {
  const p = parts(date);
  if (!p) return "Not recorded";
  return `${p.d} ${MONTHS[p.mo - 1] ?? "?"} ${p.y}`;
}

export function ageFrom(date: string | null | undefined): number | null {
  const p = parts(date);
  if (!p) return null;
  const now = new Date();
  let age = now.getFullYear() - p.y;
  const mo = now.getMonth() + 1;
  if (mo < p.mo || (mo === p.mo && now.getDate() < p.d)) age -= 1;
  return age >= 0 && age < 130 ? age : null;
}

export function formatTimestamp(ts: string): string {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return ts;
  return d.toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

export function initials(name: string) {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]?.toUpperCase()).join("") || "?";
}

export function errorStatus(err: unknown): number | undefined {
  if (err && typeof err === "object" && "status" in err) {
    const s = (err as { status: unknown }).status;
    return typeof s === "number" ? s : undefined;
  }
  return undefined;
}

export function errorMessage(err: unknown, fallback = "Something went wrong."): string {
  if (err instanceof Error && err.message) return err.message;
  return fallback;
}
