import assert from "node:assert/strict";
import test from "node:test";
import type { ReadinessReport } from "@workspace/api-client-react";
import { createReadinessReportPdf, downloadReadinessReportPdf, readinessReportPdfFilename } from "./readiness-report-pdf";

const representativeReport: ReadinessReport = {
  id: 1,
  createdAt: "2026-08-19T10:00:00.000Z",
  overallRating: "Requires Improvement",
  inspectionReadiness: "Needs Work",
  inspectionReadinessExplanation: "The service has clear foundations, but must close identified gaps before inspection.",
  overallSummary: "The service demonstrates a caring culture and reliable safeguarding practice. Focused action on record keeping and medicines governance will improve inspection readiness.",
  domainSummaries: [
    { domainName: "Safe", predictedRating: "Good", summary: "Safeguarding processes are understood and incidents are reviewed promptly." },
    { domainName: "Well-Led", predictedRating: "Requires Improvement", summary: "Governance checks need more consistent evidence and follow-up." },
  ],
  keyStrengths: ["Staff understand safeguarding responsibilities.", "Families describe care as respectful and dependable."],
  priorityImprovements: ["Complete overdue medicine competency checks.", "Evidence quality audits and management follow-up."],
};

function pdfText(document: ReturnType<typeof createReadinessReportPdf>) {
  return document.output() as string;
}

function pageCount(pdf: string) {
  return (pdf.match(/\/Type \/Page\b/g) ?? []).length;
}

test("creates a downloadable readiness PDF with every briefing section", () => {
  const pdf = pdfText(createReadinessReportPdf(representativeReport));

  for (const expectedText of [
    "CQC Readiness Report",
    "Requires Improvement",
    "Domain-by-Domain Analysis",
    "Safe",
    "Key Strengths",
    "Priority Improvements",
    "Staff understand safeguarding responsibilities.",
    "Complete overdue medicine competency checks.",
  ]) {
    assert.ok(pdf.includes(expectedText), `PDF should include ${expectedText}`);
  }
});

test("triggers a dated PDF download without an export error", () => {
  let savedFilename = "";
  assert.doesNotThrow(() => {
    downloadReadinessReportPdf(representativeReport, (_document, filename) => {
      savedFilename = filename;
    });
  });
  assert.equal(savedFilename, readinessReportPdfFilename(representativeReport));
  assert.equal(savedFilename, "unique-homecare-cqc-readiness-2026-08-19.pdf");
});

test("moves long report content onto additional pages without removing sections", () => {
  const longReport: ReadinessReport = {
    ...representativeReport,
    overallSummary: "A detailed readiness finding. ".repeat(700),
    domainSummaries: [
      {
        domainName: "Responsive",
        predictedRating: "Good",
        summary: "People receive personalised care and timely communication. ".repeat(350),
      },
    ],
    keyStrengths: ["Strength evidence is documented and reviewed. ".repeat(300)],
    priorityImprovements: ["Priority actions are owned, dated, and tracked to completion. ".repeat(300)],
  };
  const pdf = pdfText(createReadinessReportPdf(longReport));

  assert.ok(pageCount(pdf) > 1, "long reports should use additional PDF pages");
  assert.ok(pdf.includes("Domain-by-Domain Analysis"));
  assert.ok(pdf.includes("Key Strengths"));
  assert.ok(pdf.includes("Priority Improvements"));
  assert.ok(pdf.includes("Responsive"));
});