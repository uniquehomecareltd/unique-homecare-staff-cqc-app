import { jsPDF } from "jspdf";
import type { ClientFormTemplate } from "@workspace/api-client-react";

const M = 16, W = 210 - M * 2, BOTTOM = 280;
const TEAL: [number, number, number] = [15, 118, 110];
const MUTED: [number, number, number] = [107, 114, 128];
const INK: [number, number, number] = [31, 41, 55];

// The built-in PDF fonts only cover a Latin-1 style character set.
const ascii = (s: string) => s.replace(/[\u2018\u2019]/g, "'").replace(/[\u201C\u201D]/g, '"').replace(/[\u2013\u2014]/g, "-")
  .replace(/\u2026/g, "...").replace(/[\u2022\u00B7]/g, "-").replace(/\u00A0/g, " ").replace(/[^\x09\x0A\x0D\x20-\x7E\u00A3\u00E9]/g, "");

function display(kind: string, value: string) {
  if (!value) return "";
  if (kind === "date") { const d = new Date(`${value}T00:00:00`); return isNaN(d.getTime()) ? value : d.toLocaleDateString("en-GB"); }
  if (kind === "datetime") { const d = new Date(value); return isNaN(d.getTime()) ? value : d.toLocaleString("en-GB", { dateStyle: "short", timeStyle: "short" }); }
  return value;
}

export type FormPdfInput = { template: ClientFormTemplate; answers: Record<string, string>; clientName: string; statusLine: string };

/** Builds a paginated A4 PDF of a client form with its current answers. */
export function createClientFormPdf({ template: t, answers, clientName, statusLine }: FormPdfInput) {
  const doc = new jsPDF({ unit: "mm", format: "a4" });
  let y = M;
  const ensure = (h: number) => { if (y + h > BOTTOM) { doc.addPage(); y = M; } };
  const lines = (text: string, size: number, width = W) => { doc.setFontSize(size); return doc.splitTextToSize(ascii(text), width) as string[]; };
  const para = (text: string, size: number, color: [number, number, number], style: "normal" | "bold" | "italic" = "normal", gap = 1.5) => {
    doc.setFont("helvetica", style); doc.setTextColor(...color);
    const ls = lines(text, size); const lh = size * 0.42;
    for (const l of ls) { ensure(lh); doc.text(l, M, y + lh * 0.8); y += lh; }
    y += gap;
  };

  doc.setFont("helvetica", "bold"); doc.setFontSize(8); doc.setTextColor(...TEAL);
  doc.text("UNIQUE HOMECARE SERVICES LTD - CLIENT ADMISSION & GOVERNANCE", M, y + 3); y += 6;
  para(t.title, 16, INK, "bold", 1);
  para(`${t.code} - ${t.regulations}`, 9, MUTED);
  para(`Client: ${clientName}  |  ${statusLine}`, 9, MUTED);
  doc.setDrawColor(...TEAL); doc.setLineWidth(0.6); doc.line(M, y, M + W, y); y += 4;
  para(t.description, 9, INK, "normal", 3);

  for (const s of t.sections) {
    ensure(12);
    para(s.title, 12, TEAL, "bold", 1.5);
    if (s.intro) para(s.intro, 9, MUTED, "italic");
    for (const p of s.paragraphs) para(p, 9, INK, "normal", 2);
    for (const f of s.fields) {
      const value = display(f.kind, answers[f.key] ?? "");
      const isSig = f.kind === "signature";
      const labelLines = lines(f.label, 8, W - 4);
      let valueLines = value ? lines(value, isSig ? 13 : 10, W - 4) : [""];
      const lh = isSig ? 5.5 : 4.3;
      const labelH = labelLines.length * 3.4 + 0.8;
      // Keep short fields together; long answers continue across pages in linked boxes.
      ensure(Math.min(labelH + valueLines.length * lh + 4, labelH + lh * 3 + 4));
      let first = true;
      while (first || valueLines.length) {
        const room = Math.max(1, Math.floor((BOTTOM - y - 4 - (first ? labelH : 0)) / lh));
        const chunk = valueLines.slice(0, room); valueLines = valueLines.slice(room);
        const h = (first ? labelH : 0) + chunk.length * lh + 4;
        doc.setDrawColor(209, 213, 219); doc.setLineWidth(0.2); doc.roundedRect(M, y, W, h, 1, 1);
        let yy = y + 3.6;
        if (first) {
          doc.setFont("helvetica", "normal"); doc.setFontSize(8); doc.setTextColor(...MUTED);
          for (const l of labelLines) { doc.text(l, M + 2, yy); yy += 3.4; }
          yy += 0.8;
        }
        doc.setFont("helvetica", isSig ? "italic" : "normal"); doc.setFontSize(isSig ? 13 : 10); doc.setTextColor(...INK);
        for (const l of chunk) { doc.text(l, M + 2, yy); yy += lh; }
        y += h + 2; first = false;
        if (valueLines.length) { doc.addPage(); y = M; }
      }
    }
    y += 2;
  }

  const pages = doc.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i); doc.setFont("helvetica", "normal"); doc.setFontSize(7.5); doc.setTextColor(...MUTED);
    doc.setDrawColor(209, 213, 219); doc.line(M, 286, M + W, 286);
    doc.text(ascii(`Confidential when completed - ${t.code} - ${clientName}`), M, 291);
    doc.text(`Page ${i} of ${pages}`, M + W, 291, { align: "right" });
  }
  return doc;
}

export function downloadClientFormPdf(input: FormPdfInput) {
  const safe = (s: string) => ascii(s).replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "");
  createClientFormPdf(input).save(`${safe(input.template.code)}-${safe(input.template.title)}-${safe(input.clientName)}.pdf`);
}
