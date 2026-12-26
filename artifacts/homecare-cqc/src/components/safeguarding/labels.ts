import { SafeguardingReportInputConcernType, SafeguardingUpdateInputRiskLevel, SafeguardingUpdateInputStatus } from "@workspace/api-client-react";

export const CONCERN_LABELS: Record<SafeguardingReportInputConcernType, string> = {
  physical: "Physical abuse",
  emotional: "Psychological or emotional abuse",
  sexual: "Sexual abuse",
  financial: "Financial or material abuse",
  neglect: "Neglect or acts of omission",
  self_neglect: "Self-neglect",
  discriminatory: "Discriminatory abuse",
  organisational: "Organisational abuse",
  domestic: "Domestic abuse",
  modern_slavery: "Modern slavery",
  other: "Other concern",
};
export const CONCERN_TYPES = Object.values(SafeguardingReportInputConcernType);

export const STATUS_LABELS: Record<SafeguardingUpdateInputStatus, { label: string; cls: string }> = {
  reported: { label: "New report", cls: "bg-rose-50 text-rose-800 border-rose-200" },
  under_review: { label: "Under review", cls: "bg-amber-50 text-amber-800 border-amber-200" },
  referred: { label: "Referred", cls: "bg-sky-50 text-sky-800 border-sky-200" },
  closed: { label: "Closed", cls: "bg-emerald-50 text-emerald-800 border-emerald-200" },
};
export const STATUSES = Object.values(SafeguardingUpdateInputStatus);

export const RISK_LABELS: Record<SafeguardingUpdateInputRiskLevel, string> = {
  not_assessed: "Not yet assessed", low: "Low", medium: "Medium", high: "High",
};
export const RISKS = Object.values(SafeguardingUpdateInputRiskLevel);

export const label = <T extends string>(map: Record<T, string>, v: string) => (map as Record<string, string>)[v] ?? v.replace(/_/g, " ");
export function fmt(v: string, withTime = false) {
  const d = new Date(v.length === 10 ? `${v}T00:00:00` : v);
  if (isNaN(d.getTime())) return v;
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", ...(withTime ? { hour: "2-digit", minute: "2-digit" } : {}) });
}
