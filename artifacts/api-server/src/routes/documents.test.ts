import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { eq, inArray } from "drizzle-orm";
import {
  db,
  usersTable,
  documentsTable,
  auditsTable,
  auditFindingsTable,
  kloesTable,
} from "@workspace/db";
import { close, listen, request } from "../test/authenticated-request";
import {
  analyseDocumentText,
  DocumentAnalysisError,
  extractAnalysisError,
  parseAndValidateDocumentAnalysis,
  splitTextIntoChunks,
} from "../lib/documentAnalysis";
import { documentRouteDeps, processDocument } from "./documents";
import { readablePolicyDocxFixture } from "./fixtures/readable-policy-docx";

function createPdfWithText(text: string): Buffer {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>",
    `<< /Length ${Buffer.byteLength(`BT /F1 18 Tf 72 720 Td (${text}) Tj ET`, "ascii")} >>\nstream\nBT /F1 18 Tf 72 720 Td (${text}) Tj ET\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = [0];

  for (let index = 0; index < objects.length; index += 1) {
    offsets.push(Buffer.byteLength(pdf, "ascii"));
    pdf += `${index + 1} 0 obj\n${objects[index]}\nendobj\n`;
  }

  const xrefOffset = Buffer.byteLength(pdf, "ascii");
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  pdf += offsets.slice(1).map((offset) => `${String(offset).padStart(10, "0")} 00000 n `).join("\n");
  pdf += `\ntrailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(pdf, "ascii");
}

test("extracts PDF text and preserves the analysing-to-done status progression", async () => {
  const statuses: string[] = [];
  let extractedText = "";
  const expectedText = "PDF extraction regression check";
  const result = await processDocument(
    {
      id: 1,
      fileName: "regression-check.pdf",
      objectPath: "/objects/regression-check",
      contentType: "application/pdf",
    },
    {
      objectStorage: {
        async getObjectEntityFile() {
          return {
            async download() {
              return [createPdfWithText(expectedText)];
            },
          } as never;
        },
      },
      async update(values) {
        if (values.status) statuses.push(values.status);
        if (values.extractedText) extractedText = values.extractedText;
      },
      async analyse(text) {
        assert.match(text, new RegExp(expectedText));
        return {
          summary: "PDF extracted and matched to CQC safety requirements.",
          kloeMatches: [{ code: "S1", domain: "Safe", relevance: "Safeguarding policy" }],
          evidenceSuggestions: [],
          actionSuggestions: [],
        };
      },
    },
  );

  assert.match(result ?? "", new RegExp(expectedText));
  assert.match(extractedText, new RegExp(expectedText));
  assert.deepEqual(statuses, ["analysing", "done"]);
});

test("extracts DOCX text and preserves the analysing-to-done status progression", async () => {
  const statuses: string[] = [];
  let extractedText = "";
  const expectedText =
    "Medication administration policy\n\nStaff must record every dose immediately after administration.";
  const result = await processDocument(
    {
      id: 2,
      fileName: "medication-administration-policy.docx",
      objectPath: "/objects/medication-administration-policy",
      contentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    },
    {
      objectStorage: {
        async getObjectEntityFile() {
          return {
            async download() {
              return [readablePolicyDocxFixture];
            },
          } as never;
        },
      },
      async update(values) {
        if (values.status) statuses.push(values.status);
        if (values.extractedText) extractedText = values.extractedText.trim();
      },
      async analyse(text) {
        assert.equal(text.trim(), expectedText);
        return {
          summary: "DOCX medication policy extracted.",
          kloeMatches: [{ code: "S4", domain: "Safe", relevance: "Medicines management" }],
          evidenceSuggestions: [],
          actionSuggestions: [],
        };
      },
    },
  );

  assert.equal(result?.trim(), expectedText);
  assert.equal(extractedText, expectedText);
  assert.deepEqual(statuses, ["analysing", "done"]);
});

test("parseAndValidateDocumentAnalysis rejects malformed or placeholder AI output", () => {
  assert.throws(
    () => parseAndValidateDocumentAnalysis("not json at all"),
    (err: unknown) => err instanceof DocumentAnalysisError && err.code === "INVALID_AI_RESPONSE",
  );

  assert.throws(
    () =>
      parseAndValidateDocumentAnalysis(
        JSON.stringify({
          summary: "Unable to parse AI analysis result.",
          kloeMatches: [],
          evidenceSuggestions: [],
          actionSuggestions: [],
        }),
      ),
    (err: unknown) => err instanceof DocumentAnalysisError && err.code === "INVALID_AI_RESPONSE",
  );

  assert.throws(
    () =>
      parseAndValidateDocumentAnalysis(
        JSON.stringify({
          summary: "Valid length summary text here.",
          kloeMatches: [{ code: "Z9", domain: "Unknown", relevance: "Invalid KLOE" }],
          evidenceSuggestions: [],
          actionSuggestions: [],
        }),
      ),
    (err: unknown) => err instanceof DocumentAnalysisError && err.code === "INVALID_AI_RESPONSE",
  );

  const valid = parseAndValidateDocumentAnalysis(
    "```json\n" +
      JSON.stringify({
        summary: "Safeguarding policy detailing reporting duties and escalation.",
        kloeMatches: [{ code: "s1", domain: "safe", relevance: "Defines safeguarding escalation" }],
        evidenceSuggestions: [
          {
            title: "Safeguarding Policy",
            description: "Covers staff reporting responsibilities",
            evidenceType: "policy",
            kloeCode: "s1",
          },
        ],
        actionSuggestions: [
          {
            title: "Record annual safeguarding refresher",
            description: "Confirm all staff completed training",
            priority: "high",
            kloeCode: "S1",
          },
        ],
      }) +
      "\n```",
  );

  assert.equal(valid.kloeMatches[0].code, "S1");
  assert.equal(valid.kloeMatches[0].domain, "Safe");
  assert.equal(valid.evidenceSuggestions[0].evidenceType, "Policy");
  assert.equal(valid.actionSuggestions[0].priority, "High");
});

test("analyseDocumentText rejects empty text and chunks long documents cleanly", async () => {
  await assert.rejects(
    () => analyseDocumentText("   \n\t  ", "empty.pdf", async () => "{}"),
    (err: unknown) => err instanceof DocumentAnalysisError && err.code === "EMPTY_TEXT",
  );

  const longSectionA = `${"Safeguarding guidance paragraph.\n\n".repeat(700)}`;
  const longSectionB = `${"Medicines MAR chart audit rules.\n\n".repeat(700)}`;
  const combined = `${longSectionA}${longSectionB}`;
  const split = splitTextIntoChunks(combined);
  assert.ok(split.chunks.length >= 2, "Long document should split into multiple chunks");

  let calls = 0;
  const result = await analyseDocumentText(combined, "long-handbook.pdf", async () => {
    calls += 1;
    const isFirst = calls === 1;
    return JSON.stringify({
      summary: isFirst
        ? "First section covers safeguarding procedures for care workers."
        : "Second section covers medicines administration and MAR audits.",
      kloeMatches: [
        isFirst
          ? { code: "S1", domain: "Safe", relevance: "Safeguarding guidance" }
          : { code: "S4", domain: "Safe", relevance: "Medicines MAR audits" },
      ],
      evidenceSuggestions: [
        {
          title: isFirst ? "Safeguarding section" : "MAR chart audit protocol",
          description: "Documented compliance procedure",
          evidenceType: "Policy",
          kloeCode: isFirst ? "S1" : "S4",
        },
      ],
      actionSuggestions: [],
    });
  });

  assert.equal(calls, split.chunks.length);
  assert.deepEqual(
    result.kloeMatches.map((m) => m.code),
    ["S1", "S4"],
  );
  assert.equal(result.evidenceSuggestions.length, 2);
});

test("processDocument stores allowlisted error diagnostics without leaking raw provider text", async () => {
  const updates: Array<{ status?: string; analysisResult?: string | null }> = [];
  await processDocument(
    {
      id: 99,
      fileName: "policy.pdf",
      objectPath: "/objects/policy",
      contentType: "application/pdf",
    },
    {
      objectStorage: {
        async getObjectEntityFile() {
          return {
            async download() {
              return [createPdfWithText("Synthetic safeguarding policy text")];
            },
          } as never;
        },
      },
      async update(values) {
        updates.push({ status: values.status, analysisResult: values.analysisResult });
      },
      async analyse() {
        const providerErr = Object.assign(
          new Error("SECRET_RAW_PROVIDER_DETAIL_DO_NOT_LEAK"),
          { status: 400, code: "UNSUPPORTED_MODEL" },
        );
        throw providerErr;
      },
    },
  );

  const finalUpdate = updates.at(-1);
  assert.equal(finalUpdate?.status, "error");
  assert.ok(!finalUpdate?.analysisResult?.includes("SECRET_RAW_PROVIDER_DETAIL_DO_NOT_LEAK"));
  const safeError = extractAnalysisError(finalUpdate?.analysisResult);
  assert.equal(safeError?.code, "UNSUPPORTED_MODEL");
  assert.ok(safeError?.message.length && safeError.message.length > 10);
});

test("retry analysis reuses saved text, surfaces invalid AI output as error, and duplicate-error removal protects live/linked records", async () => {
  const tag = randomUUID();
  const managerId = `doc-manager-${tag}`;
  const originalStorage = documentRouteDeps.storage;
  const originalAnalyse = documentRouteDeps.analyse;
  const createdDocIds: number[] = [];
  let createdAuditId = 0;

  await db.insert(usersTable).values({ id: managerId, role: "admin" });
  const [kloe] = await db.select().from(kloesTable).limit(1);
  assert.ok(kloe, "Seeded KLOEs required");

  const server = await listen();
  try {
    const fileName = `Synthetic-Policy-${tag}.pdf`;
    const [primaryDoc] = await db
      .insert(documentsTable)
      .values({
        fileName,
        fileSize: 2048,
        contentType: "application/pdf",
        objectPath: `/objects/synthetic-primary-${tag}`,
        extractedText: "Saved PDF text about safeguarding and infection control.",
        status: "error",
      })
      .returning();
    createdDocIds.push(primaryDoc.id);

    // 1. Retry with invalid AI output must stay in status "error" with INVALID_AI_RESPONSE (never "done")
    let storageDownloadCount = 0;
    documentRouteDeps.storage = {
      async getObjectEntityFile() {
        storageDownloadCount += 1;
        throw new Error("Should not download when extractedText is already saved");
      },
    };
    documentRouteDeps.analyse = (text, name) =>
      analyseDocumentText(text, name, async () => "not valid json");

    const badRetry = await request(server, "POST", `/documents/${primaryDoc.id}/analyse`, "admin", undefined, managerId);
    assert.equal(badRetry.status, 200);
    const badBody = badRetry.body as { status: string; errorCode: string | null; errorMessage: string | null };
    assert.equal(badBody.status, "error");
    assert.equal(badBody.errorCode, "INVALID_AI_RESPONSE");
    assert.ok(badBody.errorMessage && badBody.errorMessage.includes("invalid analysis format"));
    assert.equal(storageDownloadCount, 0, "Retry should reuse saved extractedText");

    // 2. Sole error copy cannot be removed via duplicate-error endpoint
    const soleRemove = await request(
      server,
      "DELETE",
      `/documents/${primaryDoc.id}/duplicate-error`,
      "admin",
      undefined,
      managerId,
    );
    assert.equal(soleRemove.status, 409);

    // 3. Retry with valid AI output marks document "done" with validated CQC findings and clears error fields
    documentRouteDeps.analyse = (text, name) =>
      analyseDocumentText(text, name, async () =>
        JSON.stringify({
          summary: "Homecare safeguarding and infection prevention policy.",
          kloeMatches: [
            { code: "S1", domain: "Safe", relevance: "Safeguarding reporting" },
            { code: "S5", domain: "Safe", relevance: "Infection prevention controls" },
          ],
          evidenceSuggestions: [
            {
              title: "Safeguarding & IPC Policy",
              description: "Sets out staff reporting and PPE standards",
              evidenceType: "Policy",
              kloeCode: "S1",
            },
          ],
          actionSuggestions: [],
        }),
      );

    const goodRetry = await request(server, "POST", `/documents/${primaryDoc.id}/analyse`, "admin", undefined, managerId);
    assert.equal(goodRetry.status, 200);
    const goodBody = goodRetry.body as {
      status: string;
      errorCode: string | null;
      errorMessage: string | null;
      analysisResult: string | null;
    };
    assert.equal(goodBody.status, "done");
    assert.equal(goodBody.errorCode, null);
    assert.equal(goodBody.errorMessage, null);
    assert.equal(storageDownloadCount, 0);
    const parsedResult = JSON.parse(goodBody.analysisResult ?? "{}") as { kloeMatches: Array<{ code: string }> };
    assert.deepEqual(
      parsedResult.kloeMatches.map((m) => m.code),
      ["S1", "S5"],
    );

    // 4. Duplicate-error removal refuses a live "done" document
    const removeDone = await request(
      server,
      "DELETE",
      `/documents/${primaryDoc.id}/duplicate-error`,
      "admin",
      undefined,
      managerId,
    );
    assert.equal(removeDone.status, 409);

    // 5. Create two error duplicates: one linked to an audit finding, one unlinked
    const [linkedDup] = await db
      .insert(documentsTable)
      .values({
        fileName,
        fileSize: 2048,
        contentType: "application/pdf",
        objectPath: `/objects/synthetic-linked-${tag}`,
        status: "error",
      })
      .returning();
    createdDocIds.push(linkedDup.id);

    const [unlinkedDup] = await db
      .insert(documentsTable)
      .values({
        fileName: `  ${fileName.toLowerCase()}  `,
        fileSize: 2048,
        contentType: "application/pdf",
        objectPath: `/objects/synthetic-unlinked-${tag}`,
        status: "error",
      })
      .returning();
    createdDocIds.push(unlinkedDup.id);

    const [audit] = await db
      .insert(auditsTable)
      .values({
        title: `Synthetic audit ${tag}`,
        auditDate: "2026-12-20",
        inspectionType: "mock",
      })
      .returning();
    createdAuditId = audit.id;

    await db.insert(auditFindingsTable).values({
      auditId: audit.id,
      kloeId: kloe.id,
      title: `Linked finding ${tag}`,
      detail: "References failed duplicate document",
      findingType: "observation",
      documentId: linkedDup.id,
    });

    // Linked error duplicate must be refused (409)
    const removeLinked = await request(
      server,
      "DELETE",
      `/documents/${linkedDup.id}/duplicate-error`,
      "admin",
      undefined,
      managerId,
    );
    assert.equal(removeLinked.status, 409);

    // Unlinked error duplicate succeeds (204) and leaves primary "done" document intact
    const removeUnlinked = await request(
      server,
      "DELETE",
      `/documents/${unlinkedDup.id}/duplicate-error`,
      "admin",
      undefined,
      managerId,
    );
    assert.equal(removeUnlinked.status, 204);

    const [stillDone] = await db
      .select()
      .from(documentsTable)
      .where(eq(documentsTable.id, primaryDoc.id));
    assert.equal(stillDone?.status, "done");
  } finally {
    documentRouteDeps.storage = originalStorage;
    documentRouteDeps.analyse = originalAnalyse;
    await close(server);
    if (createdAuditId) {
      await db.delete(auditFindingsTable).where(eq(auditFindingsTable.auditId, createdAuditId));
      await db.delete(auditsTable).where(eq(auditsTable.id, createdAuditId));
    }
    if (createdDocIds.length > 0) {
      await db.delete(documentsTable).where(inArray(documentsTable.id, createdDocIds));
    }
    await db.delete(usersTable).where(eq(usersTable.id, managerId));
  }
});
