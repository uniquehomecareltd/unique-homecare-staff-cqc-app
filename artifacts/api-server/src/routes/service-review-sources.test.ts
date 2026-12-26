import assert from "node:assert/strict";
import test, { mock } from "node:test";
import { eq } from "drizzle-orm";
import {
  clientProfileSharesTable, clientPlansTable,
  clientSourceDocumentsTable, clientsTable, clientProfilesTable, evidenceTable,
  familySurveysTable, feedbackActionsTable, feedbackRecordsTable, kloesTable,
  kloeQuestionsTable, monthlyAuditsTable, monthlyAuditActionsTable, monthlyAuditChecksTable,
  responsiveCareTable, serviceReviewsTable, staffSurveyAnswersTable, staffSurveysTable,
  visitSpotCheckActionsTable, visitSpotChecksTable,
} from "@workspace/db";
import { openai } from "@workspace/integrations-openai-ai-server";
import { serviceSnapshot, SERVICE_CONSENT_VERSION } from "../lib/serviceReview";
import { serviceFixture } from "../test/service-review-fixture";

const reviewedProfileId = "00000000-0000-4000-8000-000000000001";
const draftProfileId = "00000000-0000-4000-8000-000000000002";
const reviewedDocumentId = "00000000-0000-4000-8000-000000000011";
const draftDocumentId = "00000000-0000-4000-8000-000000000012";

test("whole-service snapshot includes portal evidence and privacy-filtered staff/profile sources", async () => {
  await serviceFixture(async ({ tx }) => {
    await tx.insert(kloesTable).values(Array.from({ length: 20 }, (_, i) => ({
      id: i + 1, domainId: 1, code: `K${i + 1}`, question: `Synthetic KLOE ${i + 1}`, rating: "Good",
    })));
    await tx.insert(kloeQuestionsTable).values(Array.from({ length: 20 }, (_, i) => ({
      id: i + 1, kloeId: i + 1, questionText: `Synthetic criterion ${i + 1}`,
    })));

    const currentSections = {
      atAGlance: "do not send profile identifiers",
      aboutMe: "The person prefers a calm morning routine.",
      carePlan: "Intended support is to offer breakfast choices.",
      dailyRoutines: "Usually prefers a later morning visit.",
      healthMedication: "PRIVATE HEALTH PROFILE TEXT",
      risksSafeguarding: "PRIVATE SAFEGUARDING PROFILE TEXT",
      contacts: "PRIVATE CONTACT PROFILE TEXT",
      documentsReviews: "PRIVATE REVIEW NOTES TEXT",
    };
    await tx.insert(clientProfilesTable).values([
      { id: reviewedProfileId, name: "PRIVATE CLIENT NAME", status: "reviewed", version: 4,
        reviewNotes: "PRIVATE MANAGER REVIEW NOTE", sections: currentSections },
      { id: draftProfileId, name: "DRAFT CLIENT NAME", status: "draft", version: 2,
        sections: { ...currentSections, aboutMe: "DRAFT PROFILE MUST NOT BE SENT" } },
    ]);
    await tx.insert(clientsTable).values([
      { id: 77, reference: "SYNTHETIC-CARE-77", name: "Synthetic linked care client" },
      { id: 78, reference: "SYNTHETIC-CARE-78", name: "Synthetic draft care client" },
    ]);
    await tx.insert(clientProfileSharesTable).values([
      { profileId: reviewedProfileId, careClientId: 77 },
      { profileId: draftProfileId, careClientId: 78 },
    ]);
    await tx.insert(clientSourceDocumentsTable).values([
      { id: reviewedDocumentId, clientId: reviewedProfileId, fileName: "reviewed.pdf", fileSize: 20,
        contentType: "application/pdf", objectKey: "00000000-0000-4000-8000-000000000021",
        scanStatus: "clean", extractedText: "Synthetic reviewed source document." },
      { id: draftDocumentId, clientId: draftProfileId, fileName: "draft.pdf", fileSize: 20,
        contentType: "application/pdf", objectKey: "00000000-0000-4000-8000-000000000022",
        scanStatus: "clean", extractedText: "DRAFT PDF MUST NOT BE SENT." },
    ]);
    await tx.insert(clientPlansTable).values([
      { id: 81, clientId: 77, fileName: "old-plan.pdf", fileSize: 20, contentType: "application/pdf",
        extractedText: "SUPERSEDED PLAN MUST NOT BE SENT.", malwareStatus: "clean",
        uploadedAt: new Date("2025-01-01T00:00:00Z") },
      { id: 82, clientId: 77, fileName: "current-plan.pdf", fileSize: 20, contentType: "application/pdf",
        extractedText: "Current plan says offer a choice; it does not prove delivery.", malwareStatus: "clean",
        uploadedAt: new Date("2026-01-01T00:00:00Z") },
      { id: 83, clientId: 78, fileName: "draft-plan.pdf", fileSize: 20, contentType: "application/pdf",
        extractedText: "DRAFT PLAN MUST NOT BE SENT.", malwareStatus: "clean" },
    ]);

    await tx.insert(staffSurveysTable).values([
      ...Array.from({ length: 5 }, (_, i) => ({
        id: i + 1, token: `synthetic-token-${i + 1}`, staffName: `PRIVATE STAFF ${i + 1}`,
        supervisorName: "PRIVATE SUPERVISOR", surveyType: "supervision", status: "complete",
      })),
      { id: 6, token: "synthetic-wellbeing-token", staffName: "PRIVATE WELLBEING RESPONDENT",
        surveyType: "wellbeing", status: "complete" },
      { id: 7, token: "synthetic-draft-token", staffName: "PRIVATE DRAFT RESPONDENT",
        surveyType: "supervision", status: "draft" },
    ]);
    await tx.insert(staffSurveyAnswersTable).values([
      ...Array.from({ length: 5 }, (_, i) => ({
        id: i + 1, surveyId: i + 1, section: "safe", questionKey: "safe_1", rating: 4,
        notes: `PRIVATE STAFF FREE TEXT ${i + 1}`,
      })),
      { id: 6, surveyId: 6, section: "wb_emotional", questionKey: "wb_e1", rating: 1,
        notes: "PRIVATE WELLBEING RESPONSE" },
      { id: 7, surveyId: 7, section: "safe", questionKey: "safe_1", rating: 1,
        notes: "DRAFT STAFF RESPONSE" },
      ...Array.from({ length: 4 }, (_, i) => ({
        id: i + 8, surveyId: i + 1, section: "effective", questionKey: "eff_1", rating: 5,
        notes: "PRIVATE BELOW THRESHOLD RESPONSE",
      })),
    ]);

    await tx.insert(monthlyAuditsTable).values({ id: 31, clientName: "Synthetic monthly audit",
      month: "2026-01", status: "complete", notes: "Monthly audit source." });
    await tx.insert(monthlyAuditChecksTable).values({ id: 32, auditId: 31, key: "safe",
      section: "Safe", label: "Synthetic audit check", status: "complete" });
    await tx.insert(monthlyAuditActionsTable).values({ id: 33, auditId: 31, checkId: 32,
      title: "Synthetic monthly action", owner: "Test manager", deadline: "2026-12-31" });
    await tx.insert(visitSpotChecksTable).values({ id: 41, mentorId: "synthetic-service-manager",
      mentorName: "Synthetic mentor", observations: [], status: "submitted",
      strengths: "Synthetic visit observation." });
    await tx.insert(visitSpotCheckActionsTable).values({ id: 42, checkId: 41,
      title: "Synthetic visit action", owner: "Test manager", dueDate: "2026-12-31" });
    await tx.insert(familySurveysTable).values([
      { id: 51, serviceUserName: "Synthetic family subject", token: "synthetic-family-token",
        status: "submitted", additionalComments: "Synthetic family feedback." },
      { id: 52, serviceUserName: "Pending survey subject", token: "synthetic-pending-token",
        status: "pending", additionalComments: "PENDING FAMILY TEXT MUST NOT BE SENT." },
    ]);
    await tx.insert(feedbackRecordsTable).values({ id: 61, type: "compliment",
      feedbackDate: "2026-01-01", title: "Synthetic feedback log record",
      details: "Synthetic feedback detail." });
    await tx.insert(feedbackActionsTable).values({ id: 62, feedbackId: 61,
      title: "Synthetic feedback action", status: "Open" });
    await tx.insert(responsiveCareTable).values({ id: 71, clientName: "Synthetic responsive record",
      requestIdentified: "Synthetic request", raisedBy: "Client", triggerType: "Client request",
      actionTaken: "Synthetic response", differenceMade: "Synthetic recorded difference." });

    const snapshot = await serviceSnapshot(tx);
    const refs = new Set(snapshot.inventory.map(item => item.ref));
    for (const ref of [
      "staff-development:aggregate", `client-profile:${reviewedProfileId}`,
      `client-document:${reviewedDocumentId}`, "care-plan:82", "audit:31", "audit-check:32",
      "audit-action:33", "spot:41", "spot-action:42", "family:51", "feedback:61",
      "feedback-action:62", "responsive:71",
    ]) assert.ok(refs.has(ref), `${ref} should be eligible`);

    const allSourceText = JSON.stringify(snapshot.inventory.map(item =>
      snapshot.batches.flatMap(batch => Array.from(batch.refs).includes(item.ref) ? batch.text : []).join("")));
    for (const secret of [
      "PRIVATE STAFF", "PRIVATE SUPERVISOR", "PRIVATE STAFF FREE TEXT", "PRIVATE WELLBEING",
      "PRIVATE BELOW THRESHOLD RESPONSE",
      "DRAFT STAFF RESPONSE", "PRIVATE HEALTH PROFILE TEXT", "PRIVATE SAFEGUARDING PROFILE TEXT",
      "PRIVATE CONTACT PROFILE TEXT", "PRIVATE REVIEW NOTES TEXT", "DRAFT PROFILE MUST NOT BE SENT",
      "DRAFT PDF MUST NOT BE SENT", "SUPERSEDED PLAN MUST NOT BE SENT", "DRAFT PLAN MUST NOT BE SENT",
      "PRIVATE CLIENT NAME", "PRIVATE MANAGER REVIEW NOTE",
    ]) assert.ok(!allSourceText.includes(secret), `${secret} must stay outside AI prompts`);

    const records = snapshot.batches.flatMap(batch =>
      (JSON.parse(batch.text) as { records: { ref: string; text: string }[] }).records);
    const aggregateRecord = records.find(item => item.ref === "staff-development:aggregate");
    const aggregateData = aggregateRecord && JSON.parse(aggregateRecord.text) as {
      data: { groups: { section: string; surveyCount: number; responseCount: number; averageRating: number }[] };
    };
    assert.equal(aggregateData?.data.groups[0].surveyCount, 5);
    assert.equal(aggregateData?.data.groups[0].responseCount, 5);
    assert.equal(aggregateData?.data.groups[0].averageRating, 4);
    assert.ok(aggregateData?.data.groups.every(group => group.section === "safe"),
      "a group with fewer than five surveys must be suppressed");
    assert.equal(snapshot.kloes.length, 20);
    assert.ok(snapshot.excluded.some(item => item.reason.includes("Parent profile is not currently manager-reviewed")));
    assert.ok(snapshot.excluded.some(item => item.reason.includes("Superseded plan")));
    assert.equal(snapshot.fingerprint.length, 64);
    assert.equal(SERVICE_CONSENT_VERSION, 2);
  });
});

test("all KLOEs appear in the report and evidence records require an explicit current-review confirmation", async () => {
  await serviceFixture(async ({ tx, call, rawCall }) => {
    await tx.insert(kloesTable).values(Array.from({ length: 20 }, (_, i) => ({
      id: i + 1, domainId: 1, code: `K${i + 1}`, question: `Synthetic KLOE ${i + 1}`, rating: "Good",
    })));
    await tx.insert(kloeQuestionsTable).values(Array.from({ length: 20 }, (_, i) => ({
      id: i + 1, kloeId: i + 1, questionText: `Synthetic criterion ${i + 1}`,
    })));
    await tx.insert(evidenceTable).values({ id: 1, kloeId: 1, title: "Synthetic evidence",
      evidenceType: "Audit", description: "Synthetic evidence for KLOE one." });
    let aiCalls = 0;
    const ai = mock.method(openai.chat.completions, "create", (async () => {
      aiCalls++;
      const content = aiCalls === 1 ? '{"findings":[]}' : JSON.stringify({ findings: [{
        type: "supported", summary: "Synthetic source supports a cautious observation.",
        sourceRefs: ["evidence:1", "kloe:1"], kloeQuestionId: 1,
      }] });
      return { choices: [{ finish_reason: "stop", message: { content } }] };
    }) as unknown as typeof openai.chat.completions.create);
    try {
      let review = await call("PUT", "", { enabled: true, acknowledged: true, version: 0 });
      review = await call();
      assert.equal(review.current, true);
      assert.equal(review.kloeReport.length, 20);
      assert.equal(review.kloeReport[0].findings[0].type, "supported");
      assert.ok(review.kloeReport.slice(1).every(kloe => kloe.findings.length === 0));
      assert.equal(review.fingerprint?.length, 64);
      assert.equal(aiCalls, 2);

      let before = await tx.select({ id: evidenceTable.id }).from(evidenceTable);
      assert.equal(before.length, 1, "reviewing alone must not create evidence records");
      const body = { fingerprint: review.fingerprint, findingIndex: 0,
        title: "Manager-checked KLOE evidence link",
        description: "A manager-written summary of the cited source." };
      const saved = await rawCall("POST", "/evidence-drafts", body);
      assert.equal(saved.status, 201);
      assert.match((saved.body as { description: string }).description, /evidence:1/);
      assert.match((saved.body as { description: string }).description, /does not approve a rating/);
      before = await tx.select({ id: evidenceTable.id }).from(evidenceTable);
      assert.equal(before.length, 2, "the manager's explicit save creates exactly one evidence record");

      const stale = await rawCall("POST", "/evidence-drafts", body);
      assert.equal(stale.status, 409);
      before = await tx.select({ id: evidenceTable.id }).from(evidenceTable);
      assert.equal(before.length, 2, "a stale report cannot create another record");
      const [row] = await tx.select().from(serviceReviewsTable).where(eq(serviceReviewsTable.id, 1));
      assert.equal(row?.consentVersion, SERVICE_CONSENT_VERSION);
    } finally { ai.mock.restore(); }
  });
});
