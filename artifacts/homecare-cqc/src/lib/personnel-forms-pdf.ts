import { format } from "date-fns";
import { jsPDF } from "jspdf";
import type { PersonnelFormExport } from "@workspace/api-client-react";

const M = 16;
const W = 210 - M * 2;
const BOTTOM = 278;
const INK: [number, number, number] = [24, 52, 48];
const MUTED: [number, number, number] = [89, 111, 107];
const BORDER: [number, number, number] = [211, 224, 220];

/**
 * Built-in PDF fonts only cover Latin-1, so typographic punctuation is mapped to ASCII and any
 * other unsupported character becomes "?" rather than silently dropping surrounding text.
 */
export function pdfSafe(text: string) {
  return text
    .replace(/[\u2018\u2019\u201A\u2032]/g, "'").replace(/[\u201C\u201D\u201E\u2033]/g, '"')
    .replace(/[\u2013\u2014\u2212]/g, "-").replace(/\u2026/g, "...").replace(/[\u2022\u00B7]/g, "-")
    .replace(/\u00A0/g, " ").replace(/\r\n?/g, "\n")
    .replace(/[^\n\x20-\x7E\u00A1-\u00FF]/g, "?");
}

const when = (iso: string | null | undefined, withTime = true) =>
  iso ? format(new Date(iso), withTime ? "dd MMM yyyy, HH:mm" : "dd MMM yyyy") : "Not recorded";
const statusLabel = (s: string) => s.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());

/** Builds the manager download of selected submitted forms. Separate from saving so tests can inspect the bytes. */
export function createPersonnelFormsPdf(data: PersonnelFormExport) {
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4", compress: false });
  let y = M;
  const ensure = (h: number) => { if (y + h > BOTTOM) { doc.addPage(); y = M; } };
  const text = (value: string, opts: { size?: number; bold?: boolean; color?: [number, number, number]; indent?: number; gap?: number } = {}) => {
    const size = opts.size ?? 9; const indent = opts.indent ?? 0; const lh = size * 0.45;
    doc.setFont("helvetica", opts.bold ? "bold" : "normal"); doc.setFontSize(size); doc.setTextColor(...(opts.color ?? INK));
    const lines = doc.splitTextToSize(pdfSafe(value), W - indent) as string[];
    for (const line of lines) { ensure(lh); doc.text(line, M + indent, y + lh * 0.8); y += lh; }
    y += opts.gap ?? 1.5;
  };
  const rule = () => { ensure(4); doc.setDrawColor(...BORDER); doc.line(M, y, M + W, y); y += 4; };

  text("Submitted staff paperwork", { size: 16, bold: true, gap: 2 });
  text(`${data.personName} - ${data.roleApplied}`, { size: 11, gap: 1 });
  text(`Downloaded by ${data.generatedBy} on ${when(data.generatedAt)}. ${data.forms.length} form${data.forms.length === 1 ? "" : "s"} selected.`, { color: MUTED });
  text("Confidential personnel record. Contains only the submitted copies selected by a manager: no private drafts, references, uploaded files or health questionnaires. "
    + "Submitted means sent by the person; only a recorded manager verification below means it was checked. Neither is a decision that the person is cleared to work.", { size: 8, color: MUTED, gap: 4 });

  for (const form of data.forms) {
    rule();
    text(form.title, { size: 13, bold: true, gap: 1 });
    const verification = form.status === "verified" || form.status === "not_applicable"
      ? `${statusLabel(form.status)} by ${form.verifiedBy ?? "a manager"} on ${when(form.verifiedAt)}`
      : `${statusLabel(form.status)} - not verified by a manager`;
    text(`Manager verification: ${verification}`, { bold: true, size: 9, gap: 1 });
    const meta = [`Stage: ${form.phase === "recruitment" ? "Recruitment" : "Employment"}`,
      form.expiryDate ? `Expiry/review: ${when(form.expiryDate, false)}` : "",
      form.archived ? "Item archived" : "",
      (form.totalSubmissions ?? form.submissions.length) > form.submissions.length
        ? `Showing latest of ${form.totalSubmissions} submitted copies` : `${form.submissions.length} submitted cop${form.submissions.length === 1 ? "y" : "ies"} included`,
    ].filter(Boolean).join("  |  ");
    text(meta, { size: 8, color: MUTED, gap: 3 });

    [...form.submissions].reverse().forEach((entry, i) => {
      ensure(14);
      text(`${i === 0 ? "Latest submitted copy" : "Earlier submitted copy"} - submitted ${when(entry.submittedAt)} - form version ${entry.template.version}`
        + (entry.policyVersion ? ` - acknowledged document version ${entry.policyVersion}` : ""), { size: 9.5, bold: true, gap: 2 });
      for (const f of entry.template.fields) {
        ensure(9);
        text(f.label, { size: 8, color: MUTED, indent: 3, gap: 0.5 });
        text(entry.answers[f.key]?.trim() || "-", { size: 9, indent: 3, gap: 2 });
      }
      text(`Declaration ${entry.declaration ? "confirmed" : "not confirmed"} by the person.`, { size: 8, color: MUTED, indent: 3, gap: 4 });
    });
  }

  const pages = doc.getNumberOfPages();
  for (let p = 1; p <= pages; p++) {
    doc.setPage(p); doc.setDrawColor(...BORDER); doc.line(M, 285, 210 - M, 285);
    doc.setFont("helvetica", "normal"); doc.setFontSize(7.5); doc.setTextColor(...MUTED);
    doc.text(pdfSafe(`Confidential - ${data.personName} - submitted paperwork`), M, 291);
    doc.text(`Page ${p} of ${pages}`, 210 - M, 291, { align: "right" });
  }
  return doc;
}

export function personnelFormsPdfFilename(data: PersonnelFormExport) {
  const slug = data.personName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || `person-${data.personId}`;
  return `submitted-paperwork-${slug}-${format(new Date(data.generatedAt), "yyyy-MM-dd")}.pdf`;
}
