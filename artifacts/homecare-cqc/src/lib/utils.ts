import { clsx, type ClassValue } from "clsx"
import { twMerge } from "tailwind-merge"

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

/** Copy text to clipboard with a textarea fallback for iframe/restricted contexts. */
export async function copyToClipboard(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    return;
  } catch {
    // fallback: create a temporary textarea and use execCommand
  }
  const el = document.createElement("textarea");
  el.value = text;
  el.style.position = "fixed";
  el.style.top = "0";
  el.style.left = "0";
  el.style.opacity = "0";
  document.body.appendChild(el);
  el.focus();
  el.select();
  try {
    if (!document.execCommand("copy")) {
      throw new Error("Clipboard access was unavailable");
    }
  } finally {
    document.body.removeChild(el);
  }
}

export const CQC_RATINGS = [
  "Outstanding",
  "Good",
  "Requires Improvement",
  "Inadequate",
] as const;

export type CQCRating = typeof CQC_RATINGS[number];

export function getRatingColor(rating?: string | null): string {
  switch (rating) {
    case "Outstanding":
      return "bg-emerald-100 text-emerald-800 border-emerald-200 dark:bg-emerald-900/30 dark:text-emerald-300 dark:border-emerald-800";
    case "Good":
      return "bg-teal-100 text-teal-800 border-teal-200 dark:bg-teal-900/30 dark:text-teal-300 dark:border-teal-800";
    case "Requires Improvement":
      return "bg-amber-100 text-amber-800 border-amber-200 dark:bg-amber-900/30 dark:text-amber-300 dark:border-amber-800";
    case "Inadequate":
      return "bg-rose-100 text-rose-800 border-rose-200 dark:bg-rose-900/30 dark:text-rose-300 dark:border-rose-800";
    default:
      return "bg-slate-100 text-slate-800 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700";
  }
}

export function getRatingColorSolid(rating?: string | null): string {
  switch (rating) {
    case "Outstanding":
      return "bg-emerald-500 text-white";
    case "Good":
      return "bg-teal-500 text-white";
    case "Requires Improvement":
      return "bg-amber-500 text-white";
    case "Inadequate":
      return "bg-rose-500 text-white";
    default:
      return "bg-slate-300 text-slate-700 dark:bg-slate-700 dark:text-slate-300";
  }
}
