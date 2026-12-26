import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import { findMissingTemporalFormats } from "./temporal-format-guard.ts";
import {
  ApproveClientDocumentDraftBody,
  GetClientDocumentDraftResponse,
  BulkCreateActionsBody,
  CreateActionBody,
  CreateAuditBody,
  CreateEvidenceBody,
  CreateFeedbackRecordBody,
  CreateImprovementBody,
  CreateQuestionnaireBody,
  CreateResponsiveCareRecordBody,
  GetQuestionnaireResponse,
  GetEvidenceFileDownloadUrlParams,
  GetImprovementParams,
  ListActionsQueryParams,
  ListEvidenceQueryParams,
  ListKloeQuestionsQueryParams,
  ListKloesQueryParams,
  ListQuestionnaireEvidenceFilesQueryParams,
  ListQuestionnairesQueryParams,
  SavePublicQuestionnaireAnswersBody,
  SaveQuestionnaireAnswersBody,
  SaveQuestionnaireEvidenceFileBody,
  SuggestOverallRatingResponse,
  UpdateActionBody,
  UpdateFeedbackActionParams,
  UpdateStaffSurveyBody,
  UpdateImprovementBody,
} from "../src/generated/api.ts";

test("document draft contracts accept all eight care-detail suggestions and explicit approval selections", () => {
  const sections = ["careNeeds", "preferences", "communicationConsent", "mobility",
    "personalCare", "nutrition", "medicationSupport", "risksInstructions"];
  assert.equal(ApproveClientDocumentDraftBody.safeParse({ version: 1, profileVersion: 7, sections }).success, true);
  assert.equal(GetClientDocumentDraftResponse.shape.suggestions.safeParse(sections.map(section => ({
    section, text: "Synthetic sourced proposal.", sourceRefs: ["document:synthetic-source"],
  }))).success, true);
  assert.equal(ApproveClientDocumentDraftBody.safeParse({ version: 1, profileVersion: 7, sections: ["reviewDate"] }).success, false);
  assert.equal(ApproveClientDocumentDraftBody.safeParse({ version: 1, profileVersion: 7, sections: ["careNeeds", "careNeeds"] }).success, false);
});

const validImprovement = {
  identifiedDate: "2024-02-29",
  title: "Medication audit learning",
  source: "Audit",
  impact: "Reduced missed signatures.",
  evidenceIds: [1, 2],
  status: "Open",
  kloeId: null,
  staffLed: false,
};

test("temporal format guard covers every care-record request schema", () => {
  const contract = parse(readFileSync(
    new URL("../../api-spec/openapi.yaml", import.meta.url), "utf8",
  ));
  assert.deepEqual(findMissingTemporalFormats(contract), []);

  // Remove every existing temporal request constraint, independently. This
  // covers create/update bodies, nullable strings and inline YAML mappings.
  let checked = 0;
  for (const [schemaName, schema] of Object.entries(contract.components.schemas)) {
    for (const [name, property] of Object.entries((schema as any).properties ?? {})) {
      const field = property as any;
      if (!["date", "date-time"].includes(field.format)) continue;
      const modified = structuredClone(contract);
      delete modified.components.schemas[schemaName].properties[name].format;
      const failures = findMissingTemporalFormats(modified);
      if (failures.length) {
        assert.ok(failures.some((failure) => failure.includes(`${schemaName}.${name}:`)));
        checked++;
      }
    }
  }
  assert.ok(checked >= 15, `Expected create/update temporal coverage, found ${checked}`);
});

test("temporal format guard catches new fields and supports documented exceptions", () => {
  const contract = parse(`
paths:
  /care:
    post:
      requestBody:
        $ref: '#/components/requestBodies/CareBody'
components:
  requestBodies:
    CareBody:
      content:
        application/json:
          schema:
            $ref: '#/components/schemas/CareInput'
  schemas:
    CareInput:
      type: object
      properties:
        candidate: { type: string }
        update: { type: string }
        format: { type: string }
        reviewDate: { type: [string, 'null'] }
        reviewedAt: { type: string }
        dateOfBirth: { type: string }
        event_timestamp: { type: string }
        preferredTime:
          type: string
          x-temporal-format-exception: Free-text scheduling preference, not an instant.
        children:
          type: array
          items:
            $ref: '#/components/schemas/Child'
    Child:
      type: object
      properties:
        next_review_date: { type: string }
        parent: { $ref: '#/components/schemas/CareInput' }
`);
  const failures = findMissingTemporalFormats(contract);
  for (const property of ["CareInput.reviewDate", "CareInput.reviewedAt",
    "CareInput.dateOfBirth", "CareInput.event_timestamp", "Child.next_review_date"]) {
    assert.ok(failures.some((failure) => failure.startsWith(`${property}:`)), property);
  }
  assert.equal(failures.length, 5);
  const properties = contract.components.schemas.CareInput.properties;
  properties.reviewDate.format = "date";
  properties.reviewedAt.format = "date-time";
  properties.dateOfBirth.format = "date";
  properties.event_timestamp.format = "date-time";
  contract.components.schemas.Child.properties.next_review_date.format = "date";
  assert.deepEqual(findMissingTemporalFormats(contract), []);
  properties.reviewDate.format = "date-time";
  assert.match(findMissingTemporalFormats(contract)[0], /reviewDate: expected explicit format: date /);
  properties.reviewDate.format = "date";
  properties.preferredTime["x-temporal-format-exception"] = " ";
  assert.ok(findMissingTemporalFormats(contract).some((failure) =>
    failure.includes("preferredTime: x-temporal-format-exception must contain a written reason")));

  properties.preferredTime["x-temporal-format-exception"] = "Free-text preference";
  properties.reviewedAt = { anyOf: [
    { type: "null" }, { $ref: "#/components/schemas/Instant" },
  ] };
  contract.components.schemas.Instant = { type: "string" };
  assert.match(findMissingTemporalFormats(contract)[0], /CareInput.reviewedAt.*format: date-time/);
  contract.components.schemas.Instant.format = "date-time";
  assert.deepEqual(findMissingTemporalFormats(contract), []);
});

test("format: date generates strict date-only string validation", () => {
  const parsed = CreateImprovementBody.parse({
    ...validImprovement,
    targetReviewDate: "2026-09-08",
  });

  assert.equal(parsed.identifiedDate, "2024-02-29");
  assert.equal(parsed.targetReviewDate, "2026-09-08");

  for (const identifiedDate of [
    "2026-02-29",
    "2026-02-30",
    "2026-9-08",
    "08/09/2026",
    "2026-09-08T00:00:00Z",
  ]) {
    assert.equal(
      CreateImprovementBody.safeParse({
        ...validImprovement,
        identifiedDate,
      }).success,
      false,
      `Expected ${identifiedDate} to be rejected`,
    );
  }

  assert.equal(
    CreateImprovementBody.safeParse({
      ...validImprovement,
      identifiedDate: new Date("2026-09-08T00:00:00Z"),
    }).success,
    false,
  );
});

test("format: date-time validates strings before transforming to Date", () => {
  const parsed = SuggestOverallRatingResponse.shape.createdAt.parse(
    "2026-09-08T12:34:56.000Z",
  );

  assert.ok(parsed instanceof Date);
  assert.equal(parsed.toISOString(), "2026-09-08T12:34:56.000Z");
  assert.equal(
    SuggestOverallRatingResponse.shape.createdAt.safeParse("not-a-timestamp")
      .success,
    false,
  );
});

test("older care record request dates reject impossible calendar dates", () => {
  const cases = [
    {
      schema: CreateActionBody.shape.dueDate,
      valid: "2024-02-29",
      invalid: "2024-02-30",
    },
    {
      schema: CreateFeedbackRecordBody.shape.feedbackDate,
      valid: "2026-09-08",
      invalid: "2026-13-08",
    },
    {
      schema: CreateAuditBody.shape.auditDate,
      valid: "2020-02-29",
      invalid: "2021-02-29",
    },
    {
      schema: UpdateStaffSurveyBody.shape.nextReviewDate,
      valid: "2026-12-31",
      invalid: "31/12/2026",
    },
  ];

  for (const { schema, valid, invalid } of cases) {
    assert.equal(schema.safeParse(valid).success, true);
    assert.equal(schema.safeParse(invalid).success, false);
  }
});

test("action creation accepts an omitted optional due date but not a blank one", () => {
  const action = {
    kloeId: 1,
    title: "Review medication records",
    priority: "Medium",
    status: "Not Started",
  };

  assert.equal(CreateActionBody.safeParse(action).success, true);
  assert.equal(
    CreateActionBody.safeParse({ ...action, dueDate: "" }).success,
    false,
  );
});

test("request and response timestamps reject permissive Date coercion", () => {
  const completedAt = UpdateActionBody.shape.completedAt.parse(
    "2026-09-08T12:34:56.000Z",
  );
  const questionnaireCreatedAt = GetQuestionnaireResponse.shape.createdAt.parse(
    "2026-09-08T12:34:56.000Z",
  );

  assert.ok(completedAt instanceof Date);
  assert.ok(questionnaireCreatedAt instanceof Date);

  for (const invalid of [
    "2026-02-29T00:00:00Z",
    "2026-02-30T12:34:56Z",
    "2026-09-08",
    "not-a-timestamp",
    "2026-09-08T12:34:56+24:00",
    "2026-09-08T12:34:56+99:99",
    "2026-09-08T12:34:56+01:60",
    "2026-09-08T12:34:56",
    "",
    false,
    true,
    0,
    1_788_868_496_000,
    new Date("2026-09-08T12:34:56Z"),
  ]) {
    for (const schema of [
      UpdateActionBody.shape.completedAt,
      GetQuestionnaireResponse.shape.createdAt,
      SuggestOverallRatingResponse.shape.createdAt,
    ]) {
      assert.equal(
        schema.safeParse(invalid).success,
        false,
        `Expected ${String(invalid)} to be rejected`,
      );
    }
  }

  assert.equal(UpdateActionBody.shape.completedAt.safeParse(null).success, true);
  assert.equal(UpdateActionBody.shape.completedAt.safeParse(undefined).success, true);
  assert.equal(
    UpdateActionBody.shape.completedAt.safeParse(
      "2026-09-08T12:34:56+01:00",
    ).success,
    true,
  );
  for (const schema of [
    UpdateActionBody.shape.completedAt,
    GetQuestionnaireResponse.shape.createdAt,
    SuggestOverallRatingResponse.shape.createdAt,
  ]) {
    assert.equal(
      schema.parse("2024-02-29T12:34:56+01:00").toISOString(),
      "2024-02-29T11:34:56.000Z",
    );
  }
  for (const absent of [null, undefined]) {
    assert.equal(GetQuestionnaireResponse.shape.createdAt.safeParse(absent).success, false);
  }
});

test("uniqueItems generates duplicate rejection for primitive arrays", () => {
  assert.equal(
    CreateImprovementBody.shape.evidenceIds.safeParse([1, 1]).success,
    false,
  );
  assert.equal(
    UpdateImprovementBody.shape.evidenceIds.safeParse([2, 2]).success,
    false,
  );
  assert.equal(
    CreateResponsiveCareRecordBody.shape.impactAreas.safeParse([
      "Safety",
      "Safety",
    ]).success,
    false,
  );

  assert.equal(
    CreateImprovementBody.shape.evidenceIds.safeParse([1, 2]).success,
    true,
  );
});

test("integer path parameters generate positive integer validation", () => {
  assert.deepEqual(GetImprovementParams.parse({ id: "1" }), { id: 1 });
  assert.deepEqual(
    UpdateFeedbackActionParams.parse({ id: "2", actionId: "3" }),
    { id: 2, actionId: 3 },
  );
  assert.deepEqual(
    GetEvidenceFileDownloadUrlParams.parse({ id: "4", fileId: "5" }),
    { id: 4, fileId: 5 },
  );

  for (const id of ["0", "-1", "1.5", "not-a-number"]) {
    assert.equal(GetImprovementParams.safeParse({ id }).success, false);
  }
});

test("nullable integer schemas still reject fractions", () => {
  assert.equal(CreateImprovementBody.shape.kloeId.safeParse(null).success, true);
  assert.equal(CreateImprovementBody.shape.kloeId.safeParse(7).success, true);
  assert.equal(CreateImprovementBody.shape.kloeId.safeParse(7.5).success, false);
});

test("optional record-reference query filters require positive integers", () => {
  const schemas = [
    ListKloesQueryParams,
    ListEvidenceQueryParams,
    ListActionsQueryParams,
    ListKloeQuestionsQueryParams,
    ListQuestionnairesQueryParams,
    ListQuestionnaireEvidenceFilesQueryParams,
  ];

  for (const schema of schemas) {
    assert.equal(schema.safeParse({}).success, true);
    for (const id of ["0", "-1", "1.5", "not-a-number"]) {
      const field = Object.keys(schema.shape).find((key) => key.endsWith("Id"));
      assert.ok(field);
      assert.equal(
        schema.safeParse({ [field]: id }).success,
        false,
        `Expected ${field}=${id} to be rejected`,
      );
    }
  }
});

test("request-body record references require positive integers", () => {
  const cases = [
    { schema: CreateEvidenceBody.shape.kloeId, nullable: false },
    { schema: CreateActionBody.shape.kloeId, nullable: false },
    {
      schema: BulkCreateActionsBody.shape.actions.element.shape.kloeId,
      nullable: false,
    },
    { schema: CreateQuestionnaireBody.shape.kloeId, nullable: false },
    {
      schema: SaveQuestionnaireAnswersBody.shape.answers.element.shape.questionId,
      nullable: false,
    },
    {
      schema: SavePublicQuestionnaireAnswersBody.shape.answers.element.shape
        .questionId,
      nullable: false,
    },
    { schema: SaveQuestionnaireEvidenceFileBody.shape.questionId, nullable: false },
    { schema: CreateImprovementBody.shape.kloeId, nullable: true },
    { schema: UpdateImprovementBody.shape.kloeId, nullable: true },
  ];

  for (const { schema, nullable } of cases) {
    assert.equal(schema.safeParse(1).success, true);
    for (const id of [0, -1, 1.5]) {
      assert.equal(schema.safeParse(id).success, false);
    }
    assert.equal(schema.safeParse(null).success, nullable);
    assert.equal(schema.safeParse(undefined).success, nullable);
  }

  for (const id of [0, -1, 1.5]) {
    assert.equal(
      CreateImprovementBody.safeParse({
        ...validImprovement,
        evidenceIds: [id],
      }).success,
      false,
    );
    assert.equal(
      UpdateImprovementBody.safeParse({ evidenceIds: [id] }).success,
      false,
    );
  }
});

function findNonPositiveIntegerParameters(
  lines: string[],
  location: "path" | "query",
) {
  const failures: string[] = [];

  for (let index = 0; index < lines.length; index += 1) {
    if (lines[index].trim() !== `in: ${location}`) continue;

    let start = index;
    while (start >= 0 && !lines[start].trim().startsWith("- name:")) {
      start -= 1;
    }
    assert.ok(start >= 0, `Parameter at line ${index + 1} has no name`);

    const parameterIndent = lines[start].search(/\S/);
    let end = start + 1;
    while (
      end < lines.length &&
      (lines[end].trim() === "" || lines[end].search(/\S/) > parameterIndent)
    ) {
      end += 1;
    }

    const parameterLines = lines.slice(start, end);
    const parameterName = lines[start]
      .trim()
      .slice("- name:".length)
      .trim();
    if (location === "query" && !parameterName.endsWith("Id")) continue;
    if (!parameterLines.some((line) => line.trim() === "type: integer")) continue;
    if (!parameterLines.some((line) => line.trim() === "minimum: 1")) {
      failures.push(`line ${index + 1}`);
    }
  }

  return failures;
}

test("every integer path parameter is positive in the OpenAPI contract", () => {
  const openApiPath = fileURLToPath(
    new URL("../../api-spec/openapi.yaml", import.meta.url),
  );
  const lines = readFileSync(openApiPath, "utf8").split(/\r?\n/);

  assert.deepEqual(findNonPositiveIntegerParameters(lines, "path"), []);

  const contractWithoutMinimum = [...lines];
  const firstPathParameter = contractWithoutMinimum.findIndex(
    (line) => line.trim() === "in: path",
  );
  const firstMinimum = contractWithoutMinimum.findIndex(
    (line, index) =>
      index > firstPathParameter && line.trim() === "minimum: 1",
  );
  assert.ok(firstMinimum > firstPathParameter);
  contractWithoutMinimum.splice(firstMinimum, 1);

  assert.equal(findNonPositiveIntegerParameters(contractWithoutMinimum, "path").length, 1);
});

test("every integer query parameter is positive in the OpenAPI contract", () => {
  const openApiPath = fileURLToPath(
    new URL("../../api-spec/openapi.yaml", import.meta.url),
  );
  const lines = readFileSync(openApiPath, "utf8").split(/\r?\n/);

  assert.deepEqual(findNonPositiveIntegerParameters(lines, "query"), []);
});