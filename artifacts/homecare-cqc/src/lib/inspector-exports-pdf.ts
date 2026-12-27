import { jsPDF } from "jspdf";

export interface InspectorPackDomain {
  id: number;
  name: string;
  rating: string | null;
  kloeCount: number;
  ratedCount: number;
  evidenceCount: number;
  openActionCount: number;
}

export interface InspectorPackKloe {
  id: number;
  code: string;
  domainName: string;
  question: string;
  rating: string;
  notes: string;
}

export interface InspectorPackEvidence {
  id: number;
  kloeCode: string;
  title: string;
  evidenceType: string;
  description: string;
  createdDateUk: string;
}

export interface InspectorPackAction {
  id: number;
  kloeCode: string;
  title: string;
  priority: string;
  status: string;
  assignee: string;
  dueDateUk: string;
  description: string;
}

export interface InspectorPackAuditCoverage {
  month: string;
  activeClientCount: number;
  auditedCount: number;
  signedOffCount: number;
  inProgressCount: number;
  notAuditedCount: number;
}

export interface MonthlyAuditTemplateCheck {
  key: string;
  section: string;
  label: string;
}

export interface InspectorPackData {
  organisation: string;
  exportedAt: string;
  exportedDateUk: string;
  overallRating: string | null;
  expectedRatingExplanation: string;
  domains: InspectorPackDomain[];
  kloes: InspectorPackKloe[];
  evidence: InspectorPackEvidence[];
  actions: InspectorPackAction[];
  monthlyAuditCoverage: InspectorPackAuditCoverage[];
  monthlyAuditChecklist: MonthlyAuditTemplateCheck[];
}

const ORG_NAME = "Unique Homecare Services Ltd";
const MARGIN = 15;
const PAGE_WIDTH = 210;
const CONTENT_WIDTH = PAGE_WIDTH - MARGIN * 2;
const CONTENT_BOTTOM = 274;

const COLOURS = {
  ink: [24, 52, 48] as [number, number, number],
  muted: [89, 111, 107] as [number, number, number],
  teal: [20, 145, 117] as [number, number, number],
  paleTeal: [235, 248, 244] as [number, number, number],
  border: [203, 213, 225] as [number, number, number],
  white: [255, 255, 255] as [number, number, number],
  zebra: [248, 250, 252] as [number, number, number],
};

function sanitizeAscii(text: string | null | undefined): string {
  return (text ?? "")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/\u2022/g, "-")
    .replace(/\u2192/g, "->")
    .trim();
}

function formatUkToday(): string {
  const d = new Date();
  const dd = String(d.getDate()).padStart(2, "0");
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  return `${dd}/${mm}/${d.getFullYear()}`;
}

function formatMonthUk(ym: string): string {
  const m = /^(\d{4})-(\d{2})$/.exec(ym);
  return m ? `${m[2]}/${m[1]}` : ym;
}

function applyHeadersAndFooters(doc: jsPDF, documentTitle: string, exportDateUk: string) {
  const pageCount = doc.getNumberOfPages();
  for (let page = 1; page <= pageCount; page++) {
    doc.setPage(page);
    // Header bar
    doc.setFillColor(...COLOURS.ink);
    doc.rect(0, 0, PAGE_WIDTH, 13, "F");
    doc.setTextColor(...COLOURS.white);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8.5);
    doc.text(`${ORG_NAME}  |  ${documentTitle}`, MARGIN, 8.5);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    doc.text(`Exported: ${exportDateUk}`, PAGE_WIDTH - MARGIN, 8.5, { align: "right" });

    // Footer bar
    doc.setDrawColor(...COLOURS.border);
    doc.setLineWidth(0.3);
    doc.line(MARGIN, 283, PAGE_WIDTH - MARGIN, 283);
    doc.setTextColor(...COLOURS.muted);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.5);
    doc.text(`${ORG_NAME} - Exported ${exportDateUk}`, MARGIN, 289);
    doc.text(`Page ${page} of ${pageCount}`, PAGE_WIDTH - MARGIN, 289, { align: "right" });
  }
}

export function createInspectorPackPdf(pack: InspectorPackData): jsPDF {
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4", compress: false });
  const exportDateUk = pack.exportedDateUk || formatUkToday();
  let y = 20;

  const ensureSpace = (needed: number) => {
    if (y + needed > CONTENT_BOTTOM) {
      doc.addPage();
      y = 20;
    }
  };

  const sectionHeading = (title: string) => {
    ensureSpace(12);
    doc.setTextColor(...COLOURS.ink);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(11.5);
    doc.text(title, MARGIN, y);
    doc.setDrawColor(...COLOURS.teal);
    doc.setLineWidth(0.6);
    doc.line(MARGIN, y + 2, MARGIN + 35, y + 2);
    y += 8;
  };

  // Title banner
  doc.setFillColor(...COLOURS.paleTeal);
  doc.roundedRect(MARGIN, y, CONTENT_WIDTH, 24, 2, 2, "F");
  doc.setTextColor(...COLOURS.ink);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(14);
  doc.text("CQC Inspector Evidence Pack", MARGIN + 4, y + 8);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  doc.text(`${ORG_NAME}  |  Export date: ${exportDateUk}`, MARGIN + 4, y + 14);
  doc.setFont("helvetica", "bold");
  doc.text(`Expected overall rating: ${sanitizeAscii(pack.overallRating || "Not yet rated")}`, MARGIN + 4, y + 20);
  y += 30;

  // Rating summary
  if (pack.expectedRatingExplanation) {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.5);
    doc.setTextColor(...COLOURS.muted);
    const explLines = doc.splitTextToSize(sanitizeAscii(pack.expectedRatingExplanation), CONTENT_WIDTH) as string[];
    ensureSpace(explLines.length * 4 + 4);
    doc.text(explLines, MARGIN, y);
    y += explLines.length * 4 + 5;
  }

  // 1. Domains
  sectionHeading("1. CQC Domains & Self-Assessed Ratings");
  doc.setFontSize(8.5);
  for (const d of pack.domains) {
    ensureSpace(7);
    doc.setFont("helvetica", "bold");
    doc.setTextColor(...COLOURS.ink);
    doc.text(`${sanitizeAscii(d.name)}:`, MARGIN, y);
    doc.setFont("helvetica", "normal");
    doc.text(
      `${sanitizeAscii(d.rating || "Not Rated")}  (${d.ratedCount}/${d.kloeCount} KLOEs rated, ${d.evidenceCount} evidence items, ${d.openActionCount} open actions)`,
      MARGIN + 28,
      y,
    );
    y += 5.5;
  }
  y += 4;

  // 2. KLOEs
  sectionHeading(`2. Key Lines of Enquiry (${pack.kloes.length} KLOEs)`);
  for (const k of pack.kloes) {
    const qLines = doc.splitTextToSize(`${k.code} (${k.domainName}) [${k.rating}]: ${sanitizeAscii(k.question)}`, CONTENT_WIDTH) as string[];
    const nLines = k.notes ? (doc.splitTextToSize(`Notes: ${sanitizeAscii(k.notes)}`, CONTENT_WIDTH - 4) as string[]) : [];
    const blockH = qLines.length * 4 + nLines.length * 3.8 + 3;
    ensureSpace(blockH);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8.2);
    doc.setTextColor(...COLOURS.ink);
    doc.text(qLines, MARGIN, y);
    y += qLines.length * 4;
    if (nLines.length) {
      doc.setFont("helvetica", "normal");
      doc.setFontSize(7.8);
      doc.setTextColor(...COLOURS.muted);
      doc.text(nLines, MARGIN + 3, y);
      y += nLines.length * 3.8;
    }
    y += 2;
  }
  y += 3;

  // 3. Evidence Library
  sectionHeading(`3. Active Evidence Library (${pack.evidence.length} items)`);
  if (pack.evidence.length === 0) {
    ensureSpace(6);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.5);
    doc.setTextColor(...COLOURS.muted);
    doc.text("No active evidence items recorded.", MARGIN, y);
    y += 7;
  } else {
    for (const e of pack.evidence) {
      const header = `[${e.kloeCode}] ${sanitizeAscii(e.title)} (${sanitizeAscii(e.evidenceType)} - Added ${e.createdDateUk || "—"})`;
      const hLines = doc.splitTextToSize(header, CONTENT_WIDTH) as string[];
      const dLines = e.description ? (doc.splitTextToSize(sanitizeAscii(e.description), CONTENT_WIDTH - 4) as string[]) : [];
      ensureSpace(hLines.length * 4 + dLines.length * 3.8 + 3);
      doc.setFont("helvetica", "bold");
      doc.setFontSize(8.2);
      doc.setTextColor(...COLOURS.ink);
      doc.text(hLines, MARGIN, y);
      y += hLines.length * 4;
      if (dLines.length) {
        doc.setFont("helvetica", "normal");
        doc.setFontSize(7.8);
        doc.setTextColor(...COLOURS.muted);
        doc.text(dLines, MARGIN + 3, y);
        y += dLines.length * 3.8;
      }
      y += 2;
    }
  }
  y += 3;

  // 4. Action Plan
  sectionHeading(`4. Active Action Plan (${pack.actions.length} actions)`);
  if (pack.actions.length === 0) {
    ensureSpace(6);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.5);
    doc.setTextColor(...COLOURS.muted);
    doc.text("No active improvement actions recorded.", MARGIN, y);
    y += 7;
  } else {
    for (const a of pack.actions) {
      const meta = `[${a.kloeCode} | ${a.priority} | ${a.status}] ${sanitizeAscii(a.title)} (Owner: ${sanitizeAscii(a.assignee || "Unassigned")}, Due: ${a.dueDateUk || "Not set"})`;
      const mLines = doc.splitTextToSize(meta, CONTENT_WIDTH) as string[];
      const dLines = a.description ? (doc.splitTextToSize(sanitizeAscii(a.description), CONTENT_WIDTH - 4) as string[]) : [];
      ensureSpace(mLines.length * 4 + dLines.length * 3.8 + 3);
      doc.setFont("helvetica", "bold");
      doc.setFontSize(8.2);
      doc.setTextColor(...COLOURS.ink);
      doc.text(mLines, MARGIN, y);
      y += mLines.length * 4;
      if (dLines.length) {
        doc.setFont("helvetica", "normal");
        doc.setFontSize(7.8);
        doc.setTextColor(...COLOURS.muted);
        doc.text(dLines, MARGIN + 3, y);
        y += dLines.length * 3.8;
      }
      y += 2;
    }
  }
  y += 3;

  // 5. Monthly Audit Coverage
  sectionHeading("5. Monthly Client Audit Coverage");
  doc.setFontSize(8.2);
  for (const m of pack.monthlyAuditCoverage) {
    ensureSpace(6);
    doc.setFont("helvetica", "bold");
    doc.setTextColor(...COLOURS.ink);
    doc.text(formatMonthUk(m.month), MARGIN, y);
    doc.setFont("helvetica", "normal");
    doc.text(
      `${m.auditedCount} of ${m.activeClientCount} active clients audited  |  ${m.signedOffCount} signed off  |  ${m.inProgressCount} in progress/draft  |  ${m.notAuditedCount} not yet audited`,
      MARGIN + 22,
      y,
    );
    y += 5.5;
  }

  applyHeadersAndFooters(doc, "CQC Inspector Evidence Pack", exportDateUk);
  return doc;
}

export function createMonthlyAuditTemplatePdf(
  checks: MonthlyAuditTemplateCheck[],
  exportDateUk: string = formatUkToday(),
): jsPDF {
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4", compress: false });
  let y = 20;

  const ensureSpace = (needed: number) => {
    if (y + needed > CONTENT_BOTTOM) {
      doc.addPage();
      y = 20;
    }
  };

  doc.setFillColor(...COLOURS.paleTeal);
  doc.roundedRect(MARGIN, y, CONTENT_WIDTH, 18, 2, 2, "F");
  doc.setTextColor(...COLOURS.ink);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(13);
  doc.text("Monthly Client Care Log & MAR Audit Form", MARGIN + 4, y + 7.5);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  doc.text(`${ORG_NAME}  |  Blank completion template  |  Date printed: ${exportDateUk}`, MARGIN + 4, y + 13.5);
  y += 23;

  // Blank header metadata boxes
  doc.setDrawColor(...COLOURS.border);
  doc.setLineWidth(0.3);
  const fields: Array<[string, number, number]> = [
    ["Client Name:", MARGIN, 92],
    ["Client Reference / ID:", MARGIN + 96, 84],
  ];
  for (const [label, x, w] of fields) {
    doc.rect(x, y, w, 11);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(7.5);
    doc.setTextColor(...COLOURS.muted);
    doc.text(label, x + 2, y + 4);
  }
  y += 14;
  const fields2: Array<[string, number, number]> = [
    ["Audit Month (MM/YYYY):", MARGIN, 56],
    ["Auditor Name:", MARGIN + 60, 68],
    ["Audit Date (DD/MM/YYYY):", MARGIN + 132, 48],
  ];
  for (const [label, x, w] of fields2) {
    doc.rect(x, y, w, 11);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(7.5);
    doc.setTextColor(...COLOURS.muted);
    doc.text(label, x + 2, y + 4);
  }
  y += 17;

  // Group checks by section
  const sections = Array.from(new Set(checks.map((c) => c.section)));
  for (const section of sections) {
    ensureSpace(14);
    doc.setFillColor(...COLOURS.ink);
    doc.rect(MARGIN, y, CONTENT_WIDTH, 7, "F");
    doc.setTextColor(...COLOURS.white);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(9);
    doc.text(section, MARGIN + 3, y + 4.8);
    doc.setFontSize(7.5);
    doc.text("Pass   |   Action Needed   |   N/A", PAGE_WIDTH - MARGIN - 3, y + 4.8, { align: "right" });
    y += 9;

    for (const item of checks.filter((c) => c.section === section)) {
      const qLines = doc.splitTextToSize(sanitizeAscii(item.label), 120) as string[];
      const rowH = Math.max(18, qLines.length * 4.2 + 10);
      ensureSpace(rowH + 2);
      doc.setDrawColor(...COLOURS.border);
      doc.rect(MARGIN, y, CONTENT_WIDTH, rowH);
      doc.setTextColor(...COLOURS.ink);
      doc.setFont("helvetica", "bold");
      doc.setFontSize(8.2);
      doc.text(qLines, MARGIN + 3, y + 5);

      // Blank checkboxes
      doc.setFont("helvetica", "normal");
      doc.setFontSize(7.5);
      doc.rect(MARGIN + 130, y + 3, 3.5, 3.5);
      doc.text("Pass", MARGIN + 135, y + 5.8);
      doc.rect(MARGIN + 146, y + 3, 3.5, 3.5);
      doc.text("Action", MARGIN + 151, y + 5.8);
      doc.rect(MARGIN + 165, y + 3, 3.5, 3.5);
      doc.text("N/A", MARGIN + 170, y + 5.8);

      doc.setTextColor(...COLOURS.muted);
      doc.setFontSize(7.5);
      doc.text("Notes:", MARGIN + 3, y + rowH - 5);
      doc.line(MARGIN + 15, y + rowH - 4.5, PAGE_WIDTH - MARGIN - 3, y + rowH - 4.5);
      y += rowH + 2;
    }
    y += 3;
  }

  // Action tracker & sign-off
  ensureSpace(46);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9.5);
  doc.setTextColor(...COLOURS.ink);
  doc.text("Follow-Up Actions Identified", MARGIN, y);
  y += 4;
  doc.setDrawColor(...COLOURS.border);
  doc.setFillColor(...COLOURS.zebra);
  doc.rect(MARGIN, y, CONTENT_WIDTH, 7, "FD");
  doc.setFontSize(7.5);
  doc.text("Action Required", MARGIN + 2, y + 4.8);
  doc.text("Owner", MARGIN + 105, y + 4.8);
  doc.text("Deadline (DD/MM/YYYY)", MARGIN + 142, y + 4.8);
  y += 7;
  for (let i = 0; i < 3; i++) {
    doc.rect(MARGIN, y, 102, 8);
    doc.rect(MARGIN + 102, y, 38, 8);
    doc.rect(MARGIN + 140, y, CONTENT_WIDTH - 140, 8);
    y += 8;
  }

  y += 6;
  ensureSpace(22);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9.5);
  doc.setTextColor(...COLOURS.ink);
  doc.text("Manager Sign-Off", MARGIN, y);
  y += 4;
  doc.rect(MARGIN, y, 88, 13);
  doc.rect(MARGIN + 92, y, 44, 13);
  doc.rect(MARGIN + 140, y, 40, 13);
  doc.setFontSize(7.5);
  doc.setTextColor(...COLOURS.muted);
  doc.text("Manager Name:", MARGIN + 2, y + 4);
  doc.text("Signature:", MARGIN + 94, y + 4);
  doc.text("Date (DD/MM/YYYY):", MARGIN + 142, y + 4);

  applyHeadersAndFooters(doc, "Monthly Client Audit Template", exportDateUk);
  return doc;
}

export async function fetchInspectorPack(): Promise<InspectorPackData> {
  const res = await fetch(`${import.meta.env.BASE_URL}api/manager-tools/inspector-pack`, {
    credentials: "include",
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error || "Unable to export Inspector Evidence Pack.");
  }
  return res.json();
}

export async function downloadInspectorPackPdf(): Promise<void> {
  const pack = await fetchInspectorPack();
  const doc = createInspectorPackPdf(pack);
  const stamp = new Date().toISOString().slice(0, 10);
  doc.save(`unique-homecare-inspector-pack-${stamp}.pdf`);
}

export async function downloadMonthlyAuditTemplatePdf(): Promise<void> {
  const pack = await fetchInspectorPack();
  const doc = createMonthlyAuditTemplatePdf(pack.monthlyAuditChecklist, pack.exportedDateUk);
  doc.save("unique-homecare-monthly-audit-template.pdf");
}

export function getInspectorPackCsvUrl(): string {
  return `${import.meta.env.BASE_URL}api/manager-tools/inspector-pack.csv`;
}

export function getMonthlyAuditTemplateCsvUrl(): string {
  return `${import.meta.env.BASE_URL}api/manager-tools/monthly-audit-template.csv`;
}
