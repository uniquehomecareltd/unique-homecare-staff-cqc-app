import { cn } from "@/lib/utils";

const STYLE: Record<string, { label: string; cls: string }> = {
  not_started: { label: "Not started", cls: "bg-muted text-muted-foreground border-border" },
  draft: { label: "Draft", cls: "bg-amber-50 text-amber-800 border-amber-200" },
  completed: { label: "Completed", cls: "bg-emerald-50 text-emerald-800 border-emerald-200" },
};

export function FormStatus({ status }: { status: string }) {
  const s = STYLE[status] ?? STYLE.not_started;
  return <span className={cn("rounded-full border px-2.5 py-0.5 text-xs font-medium", s.cls)}>{s.label}</span>;
}
