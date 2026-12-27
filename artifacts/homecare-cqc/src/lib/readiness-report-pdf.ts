import { format } from "date-fns";
import { jsPDF } from "jspdf";
import type { ReadinessReport } from "@workspace/api-client-react";

const PDF_MARGIN = 16;
const PDF_CONTENT_WIDTH = 210 - PDF_MARGIN * 2;
const PDF_CONTENT_BOTTOM = 276;
const PDF_COLORS = {
  ink: [24, 52, 48] as [number, number, number],
  muted: [89, 111, 107] as [number, number, number],
  teal: [20, 145, 117] as [number, number, number],
  paleTeal: [235, 248, 244] as [number, number, number],
  paleBlue: [237, 246, 252] as [number, number, number],
  paleAmber: [255, 247, 224] as [number, number, number],
  paleRose: [255, 239, 240] as [number, number, number],
  border: [211, 224, 220] as [number, number, number],
  white: [255, 255, 255] as [number, number, number],
};

function pdfLines(doc: jsPDF, text: string | null | undefined, width: number, fontSize: number) {
  doc.setFontSize(fontSize);
  return doc.splitTextToSize(text?.trim() || "Not provided", width) as string[];
}

function pdfRatingColor(rating: string | null | undefined) {
  switch (rating) {
    case "Outstanding":
      return [13, 148, 136] as [number, number, number];
    case "Good":
      return [22, 163, 74] as [number, number, number];
    case "Requires Improvement":
      return [217, 119, 6] as [number, number, number];
    case "Inadequate":
      return [225, 29, 72] as [number, number, number];
    default:
      return PDF_COLORS.muted;
  }
}

function addPdfFooter(doc: jsPDF) {
  const pageCount = doc.getNumberOfPages();
  for (let page = 1; page <= pageCount; page++) {
    doc.setPage(page);
    doc.setDrawColor(...PDF_COLORS.border);
    doc.line(PDF_MARGIN, 285, 210 - PDF_MARGIN, 285);
    doc.setTextColor(...PDF_COLORS.muted);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.5);
    doc.text("Unique Homecare  •  CQC Compliance", PDF_MARGIN, 291);
    doc.text(`Page ${page} of ${pageCount}`, 210 - PDF_MARGIN, 291, { align: "right" });
  }
}

/**
 * Creates a paginated CQC readiness PDF. Keeping the document creation separate
 * from saving lets automated checks inspect the exact bytes users download.
 */
export function createReadinessReportPdf(report: ReadinessReport) {
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4", compress: false });
  const generatedAtDate = new Date(report.createdAt);
  const generatedAt = format(generatedAtDate, "dd MMM yyyy, HH:mm");
  let y = PDF_MARGIN;

  const addContinuationPage = () => {
    doc.addPage();
    doc.setFillColor(...PDF_COLORS.ink);
    doc.rect(0, 0, 210, 11, "F");
    doc.setTextColor(...PDF_COLORS.white);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(7.5);
    doc.text("UNIQUE HOMECARE  •  CQC READINESS REPORT", PDF_MARGIN, 7);
    y = 21;
  };

  const ensureSpace = (height: number) => {
    if (y + height > PDF_CONTENT_BOTTOM) addContinuationPage();
  };

  const drawSectionTitle = (title: string) => {
    ensureSpace(10);
    doc.setTextColor(...PDF_COLORS.ink);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(11);
    doc.text(title, PDF_MARGIN, y);
    doc.setDrawColor(...PDF_COLORS.teal);
    doc.setLineWidth(0.7);
    doc.line(PDF_MARGIN, y + 2.5, PDF_MARGIN + 24, y + 2.5);
    y += 9;
  };

  const drawChunkedSummary = () => {
    drawSectionTitle("Executive Summary");
    const lines = pdfLines(doc, report.overallSummary, PDF_CONTENT_WIDTH - 12, 9);
    const lineHeight = 4.5;
    let lineIndex = 0;

    while (lineIndex < lines.length) {
      ensureSpace(23);
      const availableLines = Math.max(1, Math.floor((PDF_CONTENT_BOTTOM - y - 15) / lineHeight));
      const chunk = lines.slice(lineIndex, lineIndex + availableLines);
      const boxHeight = Math.max(23, chunk.length * lineHeight + 15);

      doc.setFillColor(248, 251, 250);
      doc.setDrawColor(...PDF_COLORS.border);
      doc.roundedRect(PDF_MARGIN, y, PDF_CONTENT_WIDTH, boxHeight, 2, 2, "FD");
      doc.setTextColor(...PDF_COLORS.ink);
      doc.setFont("helvetica", "normal");
      doc.setFontSize(9);
      doc.text(chunk, PDF_MARGIN + 6, y + 10);
      y += boxHeight + 8;
      lineIndex += chunk.length;

      if (lineIndex < lines.length) addContinuationPage();
    }
    y += 4;
  };

  const drawDomains = () => {
    drawSectionTitle("Domain-by-Domain Analysis");
    for (const domain of report.domainSummaries) {
      const lines = pdfLines(doc, domain.summary, PDF_CONTENT_WIDTH - 44, 8.5);
      const lineHeight = 4;
      let lineIndex = 0;
      let isContinuation = false;

      while (lineIndex < lines.length) {
        ensureSpace(24);
        const availableLines = Math.max(1, Math.floor((PDF_CONTENT_BOTTOM - y - 20) / lineHeight));
        const chunk = lines.slice(lineIndex, lineIndex + availableLines);
        const boxHeight = Math.max(24, chunk.length * lineHeight + 20);

        doc.setFillColor(250, 252, 251);
        doc.setDrawColor(...PDF_COLORS.border);
        doc.roundedRect(PDF_MARGIN, y, PDF_CONTENT_WIDTH, boxHeight, 2, 2, "FD");
        if (!isContinuation) {
          doc.setFillColor(...pdfRatingColor(domain.predictedRating));
          doc.roundedRect(PDF_MARGIN + 5, y + 7, 27, 10, 2, 2, "F");
          doc.setTextColor(...PDF_COLORS.white);
          doc.setFont("helvetica", "bold");
          doc.setFontSize(7.5);
          doc.text(domain.predictedRating || "Not Rated", PDF_MARGIN + 18.5, y + 13, { align: "center" });
        }
        doc.setTextColor(...PDF_COLORS.ink);
        doc.setFont("helvetica", "bold");
        doc.setFontSize(9.5);
        doc.text(isContinuation ? `${domain.domainName} (continued)` : domain.domainName, PDF_MARGIN + 38, y + 9);
        doc.setTextColor(...PDF_COLORS.muted);
        doc.setFont("helvetica", "normal");
        doc.setFontSize(8.5);
        doc.text(chunk, PDF_MARGIN + 38, y + 16);
        y += boxHeight + 5;
        lineIndex += chunk.length;
        isContinuation = true;

        if (lineIndex < lines.length) addContinuationPage();
      }
    }
    y += 5;
  };

  const drawListSection = (
    title: string,
    items: string[],
    fill: [number, number, number],
    textColor: [number, number, number],
    icon: string,
  ) => {
    drawSectionTitle(title);
    const displayItems = items.length > 0 ? items : ["None recorded"];
    const lineHeight = 4;

    for (const item of displayItems) {
      const lines = pdfLines(doc, `${icon}  ${item}`, PDF_CONTENT_WIDTH - 12, 8.5);
      let lineIndex = 0;

      while (lineIndex < lines.length) {
        ensureSpace(20);
        const availableLines = Math.max(1, Math.floor((PDF_CONTENT_BOTTOM - y - 13) / lineHeight));
        const chunk = lines.slice(lineIndex, lineIndex + availableLines);
        const boxHeight = Math.max(18, chunk.length * lineHeight + 13);

        doc.setFillColor(...fill);
        doc.setDrawColor(...PDF_COLORS.border);
        doc.roundedRect(PDF_MARGIN, y, PDF_CONTENT_WIDTH, boxHeight, 2, 2, "FD");
        doc.setTextColor(...textColor);
        doc.setFont("helvetica", "normal");
        doc.setFontSize(8.5);
        doc.text(chunk, PDF_MARGIN + 6, y + 9);
        y += boxHeight + 4;
        lineIndex += chunk.length;

        if (lineIndex < lines.length) addContinuationPage();
      }
    }
    y += 5;
  };

  // Branded cover header
  doc.setFillColor(...PDF_COLORS.ink);
  doc.rect(0, 0, 210, 49, "F");
  doc.setFillColor(...PDF_COLORS.teal);
  doc.rect(0, 46, 210, 3, "F");
  doc.setTextColor(...PDF_COLORS.white);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(19);
  doc.text("Unique Homecare", PDF_MARGIN, 21);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(11);
  doc.text("CQC Readiness Report", PDF_MARGIN, 31);
  doc.setTextColor(191, 219, 211);
  doc.setFontSize(8.5);
  doc.text(`Prepared ${generatedAt}`, PDF_MARGIN, 40);
  y = 63;

  const cardGap = 5;
  const cardWidth = (PDF_CONTENT_WIDTH - cardGap) / 2;
  const cardHeight = 32;
  const readinessColor = report.inspectionReadiness === "Ready"
    ? PDF_COLORS.paleTeal
    : report.inspectionReadiness === "Nearly Ready"
      ? PDF_COLORS.paleBlue
      : report.inspectionReadiness === "Needs Work"
        ? PDF_COLORS.paleAmber
        : PDF_COLORS.paleRose;

  doc.setFillColor(...PDF_COLORS.white);
  doc.setDrawColor(...PDF_COLORS.border);
  doc.roundedRect(PDF_MARGIN, y, cardWidth, cardHeight, 2, 2, "FD");
  doc.setFillColor(...readinessColor);
  doc.setDrawColor(...PDF_COLORS.border);
  doc.roundedRect(PDF_MARGIN + cardWidth + cardGap, y, cardWidth, cardHeight, 2, 2, "FD");
  doc.setTextColor(...PDF_COLORS.muted);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(7.5);
  doc.text("OVERALL PREDICTED RATING", PDF_MARGIN + 5, y + 8);
  doc.text("INSPECTION READINESS", PDF_MARGIN + cardWidth + cardGap + 5, y + 8);
  doc.setTextColor(...pdfRatingColor(report.overallRating));
  doc.setFontSize(16);
  doc.text(report.overallRating || "Not Rated", PDF_MARGIN + 5, y + 20);
  doc.setTextColor(...PDF_COLORS.ink);
  doc.setFontSize(13);
  doc.text(report.inspectionReadiness || "Not assessed", PDF_MARGIN + cardWidth + cardGap + 5, y + 20);
  doc.setTextColor(...PDF_COLORS.muted);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(7.5);
  doc.text(pdfLines(doc, report.inspectionReadinessExplanation, cardWidth - 10, 7.5).slice(0, 2), PDF_MARGIN + cardWidth + cardGap + 5, y + 27);
  y += cardHeight + 12;

  drawChunkedSummary();
  drawDomains();
  drawListSection("Key Strengths", report.keyStrengths, PDF_COLORS.paleTeal, [22, 101, 82], "-");
  drawListSection("Priority Improvements", report.priorityImprovements, PDF_COLORS.paleAmber, [146, 88, 0], "!");

  addPdfFooter(doc);
  return doc;
}

export function readinessReportPdfFilename(report: ReadinessReport) {
  return `unique-homecare-cqc-readiness-${format(new Date(report.createdAt), "yyyy-MM-dd")}.pdf`;
}

export function downloadReadinessReportPdf(
  report: ReadinessReport,
  saveDocument: (document: jsPDF, filename: string) => void = (document, filename) => document.save(filename),
) {
  const doc = createReadinessReportPdf(report);
  saveDocument(doc, readinessReportPdfFilename(report));
}