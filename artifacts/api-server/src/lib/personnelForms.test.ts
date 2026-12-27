import test from "node:test";
import assert from "node:assert/strict";
import { preparePersonnelForm } from "./personnelForms";
import { formTemplateFor, withCustomFields } from "./personnelFormTemplates";
import { healthTermIn, normaliseCustomQuestions } from "./personnelFormQuestions";
import type { personnelItemsTable } from "@workspace/db";

type Prepare = Parameters<typeof preparePersonnelForm>;
const prepare = (it: Prepare[0], input: Prepare[1], submit: boolean) => preparePersonnelForm(it, input, submit, formTemplateFor(it.category));
const item = (category: string) => ({ category, instructions: "Actual document supplied by manager", policyVersion: "v1" } as typeof personnelItemsTable.$inferSelect);
test("structured forms validate required fields, real dates, options, version and declarations", () => {
  assert.throws(() => prepare(item("emergency_contact"), { formTemplateVersion: 2, formAnswers: {} }, false));
  assert.doesNotThrow(() => prepare(item("emergency_contact"), { formTemplateVersion: 1, formAnswers: {} }, false));
  assert.throws(() => prepare(item("emergency_contact"), { formTemplateVersion: 1, formAnswers: {}, formDeclaration: true }, true));
  const contract = { formTemplateVersion: 1, formAnswers: { document: "Terms", receivedDate: "2026-02-30", understood: "Yes", questions: "None" }, formDeclaration: true, acknowledgedVersion: "v1" };
  assert.throws(() => prepare(item("contract"), contract, true));
  contract.formAnswers.receivedDate = "2026-02-28";
  assert.doesNotThrow(() => prepare(item("contract"), contract, true));
  assert.throws(() => prepare(item("contract"), { ...contract, acknowledgedVersion: "old" }, true));
  const policy = { formTemplateVersion: 1, formAnswers: { read: "Yes", understood: "I need clarification", questions: "Please explain" }, formDeclaration: true, acknowledgedVersion: "v1" };
  assert.throws(() => prepare(item("policy"), policy, true));
  assert.doesNotThrow(() => prepare(item("policy"), policy, false));
  policy.formAnswers.understood = "Yes";
  assert.doesNotThrow(() => prepare(item("policy"), policy, true));
  assert.throws(() => prepare({ ...item("policy"), policyVersion: "" }, policy, true));
  assert.throws(() => prepare({ ...item("policy"), instructions: "" }, policy, true));
  assert.throws(() => prepare(item("policy"), { ...policy, formAnswers: { ...policy.formAnswers, read: "invalid" } }, true));
});
test("vehicle forms accept non-drivers and validate certificate dates without approving them", () => {
  const base = { formTemplateVersion: 1, formDeclaration: true, acknowledgedVersion: "v1" };
  assert.doesNotThrow(() => prepare(item("vehicle_details"), { ...base, formAnswers: { workDriving: "No" } }, true));
  assert.doesNotThrow(() => prepare(item("vehicle_insurance"), {
    ...base, formAnswers: { coverStatus: "I do not drive for work", businessUse: "Not applicable" },
  }, true));
  assert.doesNotThrow(() => prepare(item("vehicle_mot"), {
    ...base, formAnswers: { motStatus: "Vehicle is exempt or not yet due", notes: "Not yet due for first MOT" },
  }, true));
  assert.throws(() => prepare(item("vehicle_mot"), {
    ...base, formAnswers: { motStatus: "I have an MOT certificate to submit", expiryDate: "2026-02-30" },
  }, true));
});

test("organisation questions are validated on the server and never accept health topics", () => {
  const base = formTemplateFor("induction")!;
  const ok = normaliseCustomQuestions(base, [], [
    { label: "Have you read the lone working procedure?", kind: "select", required: true, options: ["Yes", "No"] },
    { label: "Health and safety induction completed by", kind: "text", required: false },
  ]);
  assert.equal(ok.length, 2);
  assert.ok(ok.every(f => f.key === ""));
  for (const label of ["Do you have any medical conditions?", "Days of sickness absence last year", "Do you have a disability?", "Name of your GP"])
    assert.throws(() => normaliseCustomQuestions(base, [], [{ label, kind: "text", required: false }]), /health questionnaire/);
  assert.throws(() => normaliseCustomQuestions(base, [], [{ label: "Anything else?", kind: "text", required: false, hint: "Include any allergies" }]));
  assert.throws(() => normaliseCustomQuestions(base, [], [{ label: "Status", kind: "select", required: false, options: ["Fine", "Pregnant"] }]));
  assert.equal(healthTermIn("Health & Social Care qualification"), null);
  for (const text of ["What medication are you currently taking?", "Medicines", "Any long-term conditions", "Do you have epilepsy?", "Occupational health referral"]) {
    assert.ok(healthTermIn(text), text);
    assert.throws(() => normaliseCustomQuestions(base, [], [{ label: text, kind: "text", required: false }]), /health questionnaire/);
    assert.throws(() => normaliseCustomQuestions(base, [], [{ label: "Notes", kind: "text", required: false, hint: text }]), /health questionnaire/);
    assert.throws(() => normaliseCustomQuestions(base, [], [{ label: "Pick one", kind: "select", required: false, options: ["None", text] }]), /health questionnaire/);
  }
  assert.throws(() => normaliseCustomQuestions(base, [], [{ label: "Induction date", kind: "text", required: false }]), /repeats/);
  assert.throws(() => normaliseCustomQuestions(base, [], [{ label: "Choose", kind: "select", required: false, options: ["Only one"] }]));
  assert.throws(() => normaliseCustomQuestions(base, [], [{ key: "org_9", label: "Unknown", kind: "text", required: false }]));
  assert.throws(() => normaliseCustomQuestions(base, [], Array.from({ length: 16 }, (_, i) => ({ label: `Q${i}`, kind: "text", required: false }))));
  const current = [{ key: "org_1", label: "Locker number", kind: "text" as const, required: false, hint: "", options: [] }];
  assert.equal(normaliseCustomQuestions(base, current, [{ key: "org_1", label: "Locker number", kind: "text", required: true }])[0].key, "org_1");
  assert.equal(normaliseCustomQuestions(base, current, [{ key: "org_1", label: "Locker number", kind: "date", required: true }])[0].key, "");
});
test("saved drafts stay on the version the person started; new work uses the current version", () => {
  const base = formTemplateFor("emergency_contact")!;
  const v2 = withCustomFields(base, [{ key: "org_1", label: "Preferred language", kind: "text", required: true, hint: "", options: [] }], 2);
  const draft = { template: base, answers: {}, declaration: false, submittedAt: null, policyVersion: "", instructions: "" };
  const withDraft = { ...item("emergency_contact"), formDraft: draft };
  const answers = { name: "A", relationship: "B", phone: "1", instructions: "None" };
  const pinned = preparePersonnelForm(withDraft, { formTemplateVersion: 1, formAnswers: answers, formDeclaration: true, acknowledgedVersion: "v1" }, true, v2);
  assert.equal(pinned.template.version, 1);
  assert.throws(() => preparePersonnelForm(item("emergency_contact"), { formTemplateVersion: 1, formAnswers: answers }, false, v2), /version has changed/);
  assert.throws(() => preparePersonnelForm(withDraft, { formTemplateVersion: 2, formAnswers: answers, formDeclaration: true, acknowledgedVersion: "v1" }, true, v2), /Preferred language/);
  const switched = preparePersonnelForm(withDraft, { formTemplateVersion: 2, formAnswers: { ...answers, org_1: "Welsh" }, formDeclaration: true, acknowledgedVersion: "v1" }, true, v2);
  assert.equal(switched.template.version, 2);
  assert.equal(switched.answers.org_1, "Welsh");
});
