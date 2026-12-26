import assert from "node:assert/strict";
import test from "node:test";
import type { PersonnelFormExport } from "@workspace/api-client-react";
import { createPersonnelFormsPdf, personnelFormsPdfFilename, pdfSafe } from "./personnel-forms-pdf";

const entry = (version: number, answer: string, submittedAt: string) => ({
  template: { category: "induction", version, title: "Induction record", description: "",
    fields: [{ key: "office", label: "Which office do you report to?", kind: "text" as const, required: true, hint: "", options: [] }] },
  answers: { office: answer }, declaration: true, submittedAt, policyVersion: "", instructions: "",
});
const data: PersonnelFormExport = {
  personId: 7, personName: "Synthetic Zoë O’Neil", roleApplied: "Care staff", generatedAt: "2026-11-26T10:00:00.000Z", generatedBy: "Synthetic Manager",
  forms: [
    { itemId: 1, title: "Induction record", category: "induction", phase: "employment", status: "verified", verifiedAt: "2026-11-20T09:00:00.000Z",
      verifiedBy: "Synthetic Manager", expiryDate: null, archived: false, totalSubmissions: 2,
      submissions: [entry(1, "North office", "2026-11-01T09:00:00.000Z"), entry(2, "South office – annex", "2026-11-10T09:00:00.000Z")] },
    { itemId: 2, title: "Emergency contact", category: "emergency_contact", phase: "employment", status: "awaiting_verification", verifiedAt: null,
      verifiedBy: null, expiryDate: null, archived: false, totalSubmissions: 3, submissions: [entry(1, "Latest only", "2026-11-12T09:00:00.000Z")] },
  ],
};

test("submitted-forms PDF shows dates, versions, verification and every selected answer", () => {
  const pdf = createPersonnelFormsPdf(data).output() as string;
  for (const expected of ["Submitted staff paperwork", "Induction record", "Verified by Synthetic Manager", "form version 2", "form version 1",
    "Earlier submitted copy", "South office - annex", "North office", "Awaiting verification - not verified by a manager",
    "Showing latest of 3 submitted copies", "Which office do you report to?", "no private drafts"]) {
    assert.ok(pdf.includes(expected), `missing ${expected}`);
  }
  assert.ok(pdf.indexOf("South office") < pdf.indexOf("North office"), "latest copy comes first");
});

test("PDF text stays within the built-in font and filenames are safe", () => {
  assert.equal(pdfSafe("“Quote” – ok… 漢"), '"Quote" - ok... ?');
  assert.equal(personnelFormsPdfFilename(data), "submitted-paperwork-synthetic-zo-o-neil-2026-11-26.pdf");
});
