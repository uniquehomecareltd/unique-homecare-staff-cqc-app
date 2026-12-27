import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { mock } from "node:test";
import express from "express";
import { eq, sql } from "drizzle-orm";
import { db, usersTable, personnelTable, healthFormsTable, personnelDocumentsTable, questionnaireEvidenceFilesTable, documentsTable } from "@workspace/db";
import router from "./index";
import { personnelFileStore, personnelScanner } from "../lib/personnelFiles";
import { healthTemplate } from "./staff-health";
import { serviceSnapshot } from "../lib/serviceReview";
import { ObjectStorageService } from "../lib/objectStorage";
import { extractText } from "./documents";

test("private staff portal: health, applicant isolation, references, onboarding and verified paperwork", async () => {
  await db.transaction(async tx => {
    const tables = ["users", "staff_invites", "staff_health_rounds", "staff_health_forms", "personnel",
      "personnel_references", "personnel_items", "personnel_documents", "personnel_commands", "personnel_form_versions",
      "kloes", "kloe_questions", "questionnaires", "questionnaire_answers", "questionnaire_evidence_files",
      "evidence", "actions", "improvements", "documents", "client_source_documents", "feedback_records",
      "monthly_audits", "monthly_audit_checks", "visit_spot_checks", "family_surveys", "responsive_care",
      "care_client_plans", "domains", "audits", "audit_findings", "feedback_actions", "monthly_audit_actions",
      "visit_spot_check_actions", "staff_surveys"];
    for (const name of tables) await tx.execute(sql.raw(`CREATE TEMP TABLE "${name}" (LIKE public."${name}" INCLUDING ALL) ON COMMIT DROP`));
    await tx.execute(sql`SET LOCAL search_path TO pg_temp`);
    for (const name of ["staff_health_rounds", "staff_health_forms", "personnel", "personnel_references", "personnel_items"]) {
      await tx.execute(sql.raw(`CREATE TEMP SEQUENCE "${name}_test_seq" START 1000`));
      await tx.execute(sql.raw(`ALTER TABLE "${name}" ALTER COLUMN id SET DEFAULT nextval('${name}_test_seq')`));
    }
    await tx.insert(usersTable).values([
      { id: "portal-manager", role: "admin", staffCode: "TEST-M", firstName: "Synthetic", lastName: "Manager", forcePasswordChange: "false" },
      { id: "portal-staff", role: "staff", staffCode: "TEST-S", firstName: "Synthetic", lastName: "Owner", forcePasswordChange: "false" },
      { id: "portal-other", role: "staff", staffCode: "TEST-O", firstName: "Synthetic", lastName: "Other", forcePasswordChange: "false" },
    ]);
    const transactionMock = mock.method(db, "transaction", async (work: (connection: typeof tx) => Promise<unknown>) => tx.transaction(work));
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      const id = req.get("x-test-user");
      req.user = id ? { id, role: id === "portal-manager" ? "admin" : "staff" } as Express.User : undefined;
      req.isAuthenticated = (() => !!req.user) as typeof req.isAuthenticated;
      next();
    });
    app.use(router);
    const server = app.listen(0, "127.0.0.1");
    await new Promise<void>(resolve => server.once("listening", resolve));
    const address = server.address() as { port: number };
    const url = `http://127.0.0.1:${address.port}`;
    // Synthetic-only fixture response type; never log private API payloads.
    async function call(method: string, path: string, body?: unknown, user: string | null = "portal-manager", token?: string) {
      const response = await fetch(url + path, { method, headers: {
        ...(user ? { "x-test-user": user } : {}), ...(token ? { "X-Portal-Token": token } : {}),
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      const text = await response.text();
      return { status: response.status, body: (text.startsWith("{") || text.startsWith("[") ? JSON.parse(text) : text) as any };
    }
    const command = (data: Record<string, unknown>, user: string | null = "portal-manager", token?: string) =>
      call("POST", token ? "/recruitment-access/application" : "/staff-portal/hr", { requestId: randomUUID(), ...data }, user, token);
    const appData = { phone: "000-test", address: "Synthetic test address", qualifications: "Test qualification",
      experience: "Synthetic experience", employmentHistory: "Synthetic employer 2020–2026; left for test role",
      gapExplanation: "None", referees: "Synthetic referee", declaration: true };
    let uploadMock: ReturnType<typeof mock.method> | undefined, readMock: ReturnType<typeof mock.method> | undefined,
      scanMock: ReturnType<typeof mock.method> | undefined, unchangedMock: ReturnType<typeof mock.method> | undefined,
      removeMock: ReturnType<typeof mock.method> | undefined;
    try {
      assert.equal((await call("GET", "/staff-portal", undefined, null)).status, 401);
      const round = { requestId: randomUUID(), title: "Synthetic health round", dueDate: null, instructions: "", privacyConfirmed: true };
      assert.equal((await call("POST", "/staff-portal/health-rounds", round, "portal-staff")).status, 403);
      const created = await call("POST", "/staff-portal/health-rounds", round);
      assert.equal(created.status, 200);
      assert.equal(created.body.forms.length, 3);
      assert.equal((await call("POST", "/staff-portal/health-rounds", round)).body.forms.length, 3);
      const ownList = await call("GET", "/staff-portal", undefined, "portal-staff");
      assert.equal(ownList.body.forms.length, 1);
      const id = ownList.body.forms[0].id;
      assert.equal((await call("GET", `/staff-portal/health-forms/${id}`, undefined, "portal-other")).status, 404);
      const answers = healthTemplate.questions.map(q => ({ questionKey: q.key, response: "prefer_not_to_say", notes: "Private synthetic health canary" }));
      const save = { revision: 0, acknowledged: true, submit: false, answers };
      assert.equal((await call("PUT", `/staff-portal/health-forms/${id}`, save, "portal-staff")).status, 200);
      const hidden = (await call("GET", `/staff-portal/health-forms/${id}`)).body;
      assert.equal(hidden.canReadAnswers, false); assert.deepEqual(hidden.answers, []);
      assert.equal((await call("PUT", `/staff-portal/health-forms/${id}`, { ...save, answers: [] }, "portal-staff")).status, 409);
      const submit = { ...save, revision: 1, submit: true };
      assert.equal((await call("PUT", `/staff-portal/health-forms/${id}`, submit, "portal-staff")).status, 200);
      assert.equal((await call("PUT", `/staff-portal/health-forms/${id}`, submit, "portal-staff")).status, 200);
      assert.equal((await call("GET", `/staff-portal/health-forms/${id}`)).body.answers.length, 8);
      assert.equal((await call("PUT", `/staff-portal/health-forms/${id}`, { ...submit, answers: [] }, "portal-manager")).status, 400);
      await call("POST", `/staff-portal/health-rounds/${created.body.rounds[0].id}/cancel`);
      assert.equal((await call("GET", `/staff-portal/health-forms/${id}`, undefined, "portal-staff")).body.summary.status, "submitted");

      const workspace = await call("GET", "/staff-portal/hr");
      assert.equal(workspace.status, 200);
      assert.ok(!JSON.stringify(workspace.body).includes("Private synthetic health canary"));
      const staffPerson = workspace.body.people.find((p: any) => p.userId === "portal-staff");
      assert.equal((await call("GET", "/staff-portal/hr", undefined, "portal-staff")).body.people.length, 1);
      const invite = { action: "invite", requestId: randomUUID(), name: "Synthetic Applicant", email: "applicant@portal-test.invalid", roleApplied: "Care worker" };
      assert.equal((await command(invite, "portal-staff")).status, 403);
      const issued = await command(invite);
      assert.equal(issued.status, 200);
      const token = new URL(issued.body.shareUrl).hash.slice(1);
      const repeated = await command(invite);
      assert.equal(repeated.body.workspace.people.length, issued.body.workspace.people.length);
      const applicant = issued.body.workspace.people.find((p: any) => p.email === invite.email);
      const load = await call("GET", "/recruitment-access/application", undefined, null, token);
      assert.equal(load.status, 200); assert.equal(load.body.people.length, 1);
      assert.deepEqual(load.body.references, []);
      assert.ok(!JSON.stringify(load.body).includes("accessHash"));
      assert.equal((await call("GET", "/clients", undefined, null, token)).status, 401);
      assert.equal((await call("GET", "/staff-portal", undefined, null, token)).status, 401);
      assert.equal((await command({ action: "configure_person", id: staffPerson.id, revision: 0, referenceRequirement: 0, referencePolicy: "bad" }, null, token)).status, 403);
      const saved = await command({ action: "save_application", id: applicant.id, revision: 0, application: appData }, null, token);
      assert.equal(saved.status, 200);
      assert.equal((await call("GET", "/staff-portal/hr")).body.people.find((p: any) => p.id === applicant.id).application, null);
      assert.equal(saved.body.workspace.people[0].application.phone, appData.phone);
      const submitted = await command({ action: "submit_application", id: applicant.id, revision: 1, application: appData }, null, token);
      assert.equal(submitted.status, 200);
      assert.equal(submitted.body.workspace.people[0].history.at(-1).snapshot.phone, appData.phone);
      await command({ action: "decision", id: applicant.id, revision: 2, decision: "corrections", notes: "Please clarify your employment dates." });
      const corrections = await call("GET", "/recruitment-access/application", undefined, null, token);
      assert.equal(corrections.body.people[0].stage, "corrections");
      assert.equal(corrections.body.people[0].interviewNotes, "");
      await command({ action: "save_application", id: applicant.id, revision: 3, application: { ...appData, phone: "UNSENT-CORRECTION" } }, null, token);
      const managerCopy = (await call("GET", "/staff-portal/hr")).body.people.find((p: any) => p.id === applicant.id);
      assert.equal(managerCopy.application.phone, appData.phone);
      assert.ok(!JSON.stringify(managerCopy).includes("UNSENT-CORRECTION"));
      await command({ action: "submit_application", id: applicant.id, revision: 4, application: appData }, null, token);
      const ref = await command({ action: "create_reference", personId: applicant.id, name: "Synthetic Referee",
        email: "referee@portal-test.invalid", relationship: "Previous care employer" });
      assert.equal(ref.status, 200);
      const refToken = new URL(ref.body.shareUrl).hash.slice(1);
      assert.equal((await call("GET", "/recruitment-access/application", undefined, null, refToken)).status, 401);
      assert.equal((await call("GET", "/recruitment-access/reference", undefined, null, token)).status, 401);
      const refResponse = { employmentDates: "2020–2026", role: "Care worker", reasonForLeaving: "New role", comments: "Confidential reference canary", declaration: true };
      assert.equal((await call("POST", "/recruitment-access/reference", refResponse, null, refToken)).status, 200);
      assert.equal((await call("POST", "/recruitment-access/reference", refResponse, null, refToken)).status, 200);
      assert.equal((await call("POST", "/recruitment-access/reference", { ...refResponse, comments: "late edit" }, null, refToken)).status, 409);
      assert.ok(!JSON.stringify((await call("GET", "/recruitment-access/application", undefined, null, token)).body).includes("Confidential reference canary"));
      const aiInventory = JSON.stringify(await serviceSnapshot(tx));
      assert.ok(!aiInventory.includes("Private synthetic health canary"));
      assert.ok(!aiInventory.includes("Confidential reference canary"));
      assert.ok(!aiInventory.includes("Synthetic test address"));
      assert.ok(!aiInventory.includes("applicant@portal-test.invalid"));
      const referenceId = ref.body.workspace.references[0].id;
      await command({ action: "verify_reference", id: referenceId, notes: "Synthetic source checked independently." });
      await command({ action: "configure_person", id: applicant.id, revision: 5, referenceRequirement: 1, referencePolicy: "One relevant prior care employer for this synthetic role.", retentionUntil: null });
      await command({ action: "decision", id: applicant.id, revision: 6, decision: "offered", notes: "Synthetic conditional offer." });
      await command({ action: "decision", id: applicant.id, revision: 7, decision: "accepted", notes: "Synthetic acceptance." });
      const onboard = { action: "onboard", id: applicant.id, revision: 8, requestId: randomUUID() };
      const joined = await command(onboard);
      assert.equal(joined.status, 200); assert.match(joined.body.staffCode, /^HR-/);
      assert.equal((await command(onboard)).body.staffCode, joined.body.staffCode);
      assert.equal((await call("GET", "/recruitment-access/application", undefined, null, token)).status, 401);
      const employee = joined.body.workspace.people.find((p: any) => p.id === applicant.id);
      const [account] = await tx.select().from(usersTable).where(eq(usersTable.id, employee.userId));
      assert.equal(account.role, "staff"); assert.equal(account.forcePasswordChange, "true");

      const requested = await command({ action: "create_item", personId: staffPerson.id, title: "Synthetic policy acknowledgement",
        category: "policy", phase: "employment", policyVersion: "v1", instructions: "Synthetic policy text", retentionUntil: null });
      const item = requested.body.workspace.items.find((i: any) => i.title === "Synthetic policy acknowledgement");
      assert.equal((await command({ action: "save_item", id: item.id, revision: 0, responseText: "intrusion" }, "portal-other")).status, 404);
      assert.equal((await command({ action: "submit_item", id: item.id, revision: 0, responseText: "", acknowledgedVersion: "v1" }, "portal-staff")).status, 200);
      assert.equal((await command({ action: "review_item", id: item.id, revision: 1, status: "verified", notes: "Self verification" }, "portal-staff")).status, 403);
      assert.equal((await command({ action: "review_item", id: item.id, revision: 1, status: "verified", notes: "Verified current acknowledgement." })).status, 200);

      const documentItem = requested.body.workspace.items.find((i: any) => i.personId === staffPerson.id && i.category === "identity");
      uploadMock = mock.method(personnelFileStore, "uploadUrl", async () => "https://storage.invalid/synthetic-upload");
      const pdf = Buffer.from("%PDF-1.4\nsynthetic fixture");
      readMock = mock.method(personnelFileStore, "read", async () => ({ bytes: pdf, generation: "synthetic-generation" }));
      scanMock = mock.method(personnelScanner, "scan", async () => "clean");
      unchangedMock = mock.method(personnelFileStore, "unchanged", async () => true);
      removeMock = mock.method(personnelFileStore, "remove", async () => undefined);
      const fileInput = { itemId: documentItem.id, fileName: "synthetic.pdf", contentType: "application/pdf", size: pdf.length };
      assert.equal((await call("POST", "/personnel-files/uploads", fileInput, "portal-other")).status, 404);
      const upload = await call("POST", "/personnel-files/uploads", fileInput, "portal-staff");
      assert.equal(upload.status, 200);
      const privatePath = `/objects/personnel/${upload.body.id}`;
      const storage = new ObjectStorageService();
      await assert.rejects(storage.getObjectEntityFile(privatePath));
      await assert.rejects(storage.getSignedDownloadUrl(privatePath));
      await assert.rejects(extractText(privatePath, "application/pdf", { getObjectEntityFile: async () => { throw new Error("Must not read"); } }));
      assert.equal((await call("POST", "/questionnaires/123/evidence-files", {
        questionId: 1, objectPath: privatePath, fileName: "private.pdf", fileType: "application/pdf", fileSize: pdf.length,
      })).status, 403);
      assert.equal((await call("POST", "/documents", {
        objectPath: privatePath, fileName: "private.pdf", contentType: "application/pdf", fileSize: pdf.length,
      })).status, 403);
      // Even a pre-existing, forged general-evidence alias cannot sign or analyse it.
      await tx.insert(questionnaireEvidenceFilesTable).values({ id: 9001, questionnaireId: 123, questionId: 1,
        objectPath: privatePath, fileName: "private.pdf", fileType: "application/pdf", fileSize: pdf.length });
      assert.equal((await call("GET", "/questionnaires/123/evidence-files/9001/download-url")).status, 403);
      await tx.insert(documentsTable).values({ id: 9001, objectPath: privatePath, fileName: "private.pdf",
        contentType: "application/pdf", fileSize: pdf.length, extractedText: "MUST NEVER REACH AI", status: "done" });
      assert.equal((await call("POST", "/documents/9001/analyse")).status, 403);
      assert.equal((await call("GET", `/personnel-files/${upload.body.id}/download`, undefined, "portal-staff")).status, 423);
      assert.equal((await call("POST", `/personnel-files/${upload.body.id}/scan`, undefined, "portal-staff")).body.status, "clean");
      assert.equal((await call("GET", `/personnel-files/${upload.body.id}/download`, undefined, "portal-other")).status, 404);
      assert.equal((await call("GET", `/personnel-files/${upload.body.id}/download`, undefined, "portal-staff")).status, 200);
      const dbs = requested.body.workspace.items.find((i: any) => i.personId === staffPerson.id && i.category === "dbs");
      assert.equal((await call("POST", "/personnel-files/uploads", { ...fileInput, itemId: dbs.id }, "portal-staff")).status, 400);
      const erased = await command({ action: "remove_document", id: documentItem.id, revision: 1, documentId: upload.body.id, notes: "Synthetic retention deletion." });
      assert.equal(erased.status, 200);
      assert.equal((await call("GET", `/personnel-files/${upload.body.id}/download`, undefined, "portal-staff")).status, 423);
      assert.equal((await tx.select().from(personnelDocumentsTable).where(eq(personnelDocumentsTable.id, upload.body.id)))[0].status, "removed");
      // Existing employees can complete their own application, without changing
      // their employment stage or exposing drafts to managers.
      {
      let employee = (await call("GET", "/staff-portal/hr", undefined, "portal-staff")).body.people[0];
      assert.equal((await command({ action: "save_application", id: employee.id, revision: employee.revision, application: appData }, "portal-manager")).status, 403);
      const employeeDraft = await command({ action: "save_application", id: employee.id, revision: employee.revision, application: appData }, "portal-staff");
      assert.equal(employeeDraft.status, 200);
      employee = employeeDraft.body.workspace.people[0];
      assert.equal(employee.stage, "employee");
      assert.equal((await call("GET", "/staff-portal/hr")).body.people.find((p: any) => p.id === employee.id).application, null);
      const employeeSent = await command({ action: "submit_application", id: employee.id, revision: employee.revision, application: appData }, "portal-staff");
      assert.equal(employeeSent.status, 200);
      assert.equal(employeeSent.body.workspace.people[0].stage, "employee");
      assert.deepEqual((await call("GET", "/staff-portal/hr")).body.people.find((p: any) => p.id === employee.id).application, appData);
      // Existing personnel files must reflect the account archive, not just
      // stop being created during employee sync. Restoring preserves stage.
      const eligibleBeforeArchive = (await call("GET", "/staff-portal")).body.eligibleRecipients;
      await tx.update(usersTable).set({ archivedAt: new Date() }).where(eq(usersTable.id, "portal-staff"));
      const archived = (await call("GET", "/staff-portal/hr")).body.people.find((p: any) => p.id === employee.id);
      assert.equal(archived.stage, "archived");
      assert.deepEqual(archived.application, appData);
      assert.equal((await call("GET", "/staff-portal")).body.forms.find((f: any) => f.id === id).staffArchived, true);
      assert.equal((await call("GET", "/staff-portal")).body.eligibleRecipients, eligibleBeforeArchive - 1);
      assert.equal((await call("GET", "/staff-portal/hr", undefined, "portal-staff")).status, 403);
      await tx.update(usersTable).set({ archivedAt: null }).where(eq(usersTable.id, "portal-staff"));
      assert.equal((await call("GET", "/staff-portal/hr")).body.people.find((p: any) => p.id === employee.id).stage, "employee");
      }
      // Every paperwork category has a real, validated online form.
      const formWorkspace = (await call("GET", "/staff-portal/hr")).body;
      assert.equal(formWorkspace.formTemplates.length, 21);
      const staffVehicles = (await call("GET", "/staff-portal/hr", undefined, "portal-staff")).body;
      const staffVehiclesAgain = (await call("GET", "/staff-portal/hr", undefined, "portal-staff")).body;
      for (const category of ["vehicle_details", "vehicle_insurance", "vehicle_mot"]) {
        const records = staffVehicles.items.filter((i: any) => i.category === category);
        assert.equal(records.length, 1, `${category} is automatically available to existing staff`);
        assert.equal(records[0].phase, "employment");
        assert.equal(records[0].status, "missing");
        assert.equal(staffVehiclesAgain.items.filter((i: any) => i.category === category).length, 1);
        assert.equal(staffVehiclesAgain.items.find((i: any) => i.category === category).id, records[0].id);
      }
      for (const template of formWorkspace.formTemplates) {
        const createdForm = await command({ action: "create_item", personId: staffPerson.id,
          title: `Synthetic online ${template.category}`, category: template.category, phase: "employment",
          instructions: "Synthetic document content for review", policyVersion: ["policy", "contract"].includes(template.category) ? "test-v1" : "" });
        assert.equal(createdForm.status, 200);
        let item = createdForm.body.workspace.items.find((i: any) => i.title === `Synthetic online ${template.category}`);
        const answers = Object.fromEntries(template.fields.map((f: any) => [f.key,
          f.kind === "date" ? "2026-11-23" : f.kind === "email" ? "synthetic@example.invalid" :
          f.kind === "select" ? f.options[0] : f.kind === "tel" ? "00000000000" : "Private synthetic form answer"]));
        const input = { action: "save_form", id: item.id, revision: item.revision, formTemplateVersion: template.version,
          formAnswers: answers, formDeclaration: false, acknowledgedVersion: item.policyVersion };
        assert.equal((await command(input, "portal-manager")).status, 403);
        assert.equal((await command(input, "portal-other")).status, 404);
        const draft = await command(input, "portal-staff");
        assert.equal(draft.status, 200);
        item = draft.body.workspace.items.find((i: any) => i.id === item.id);
        assert.ok(item.formDraft);
        const hiddenDraft = (await call("GET", "/staff-portal/hr")).body.items.find((i: any) => i.id === item.id);
        assert.equal(hiddenDraft.formDraft, null);
        assert.deepEqual(hiddenDraft.formSubmissions, []);
        assert.equal(JSON.stringify(hiddenDraft).includes("Private synthetic form answer"), false);
        assert.equal((await command({ ...input, revision: item.revision, action: "submit_form" }, "portal-staff")).status, 400);
        assert.equal((await command({ ...input, revision: item.revision, formAnswers: { unknown: "value" } }, "portal-staff")).status, 400);
        const submission = { ...input, revision: item.revision, action: "submit_form", formDeclaration: true, requestId: randomUUID() };
        const sent = await call("POST", "/staff-portal/hr", submission, "portal-staff");
        assert.equal(sent.status, 200);
        assert.equal((await call("POST", "/staff-portal/hr", submission, "portal-staff")).status, 200);
        item = sent.body.workspace.items.find((i: any) => i.id === item.id);
        assert.equal(item.status, "awaiting_verification");
        assert.equal(item.formDraft, null);
        assert.equal(item.formSubmissions.length, 1);
        assert.deepEqual(item.formSubmissions[0].answers, answers);
        assert.equal((await command({ ...input, revision: item.revision }, "portal-staff")).status, 409);
        const managerCopy = (await call("GET", "/staff-portal/hr")).body.items.find((i: any) => i.id === item.id);
        assert.equal(managerCopy.formSubmissions[0].template.category, template.category);
        assert.ok(managerCopy.formSubmissions[0].submittedAt);
        // Correction drafts remain private; the last submitted copy survives.
        const correction = await command({ action: "review_item", id: item.id, revision: item.revision, status: "requested", notes: "Please check your answers." });
        assert.equal(correction.status, 200);
        item = correction.body.workspace.items.find((i: any) => i.id === item.id);
        const savedCorrection = await command({ ...input, revision: item.revision }, "portal-staff");
        assert.equal(savedCorrection.status, 200);
        const stillSubmitted = (await call("GET", "/staff-portal/hr")).body.items.find((i: any) => i.id === item.id);
        assert.equal(stillSubmitted.formDraft, null);
        assert.deepEqual(stillSubmitted.formSubmissions[0].answers, answers);
        assert.equal((await command({ action: "review_item", id: item.id, revision: stillSubmitted.revision, status: "verified", notes: "Must not verify a private draft." })).status, 400);
      }
      const freshApplicant = await command({ action: "invite", name: "Synthetic Form Applicant", email: "forms@portal-test.invalid", roleApplied: "Care Assistant" });
      const formToken = freshApplicant.body.shareUrl.split("#")[1];
      const applicantForms = (await call("GET", "/recruitment-access/application", undefined, null, formToken)).body;
      assert.ok(applicantForms.items.every((i: any) => i.phase === "recruitment"));
      const applicantContact = applicantForms.items.find((i: any) => i.category === "personal_details");
      const applicantDraft = await command({ action: "save_form", id: applicantContact.id, revision: applicantContact.revision,
        formTemplateVersion: 1, formAnswers: { fullName: "Applicant private canary" }, formDeclaration: false }, null, formToken);
      assert.equal(applicantDraft.status, 200);
      assert.equal(applicantDraft.body.workspace.items.find((i: any) => i.id === applicantContact.id).formDraft.answers.fullName, "Applicant private canary");
      assert.equal((await call("GET", "/staff-portal/hr")).body.items.find((i: any) => i.id === applicantContact.id).formDraft, null);
      const protectedEmployment = (await call("GET", "/staff-portal/hr")).body.items.find((i: any) => i.personId === staffPerson.id && i.phase === "employment");
      assert.equal((await command({ action: "save_form", id: protectedEmployment.id, revision: protectedEmployment.revision,
        formTemplateVersion: 1, formAnswers: {} }, null, formToken)).status, 404);
      // Organisation questions: manager-only, previewed, versioned, never medical, never changing saved drafts.
      const questions = [{ label: "Which office do you report to?", kind: "select", required: true, options: ["North", "South"] }];
      const previewCmd = { action: "preview_form_questions", category: "induction", formTemplateVersion: 1, customQuestions: questions };
      assert.equal((await command(previewCmd, "portal-staff")).status, 403);
      assert.equal((await command(previewCmd, null, formToken)).status, 403);
      assert.equal((await command({ ...previewCmd, customQuestions: [{ label: "Any medical conditions we should know?", kind: "textarea", required: false }] })).status, 400);
      for (const bad of [{ label: "What medication are you currently taking?" }, { label: "Notes", hint: "List any medicines" }]) {
        const refused = await command({ ...previewCmd, customQuestions: [{ kind: "text", required: false, ...bad }] });
        assert.equal(refused.status, 400);
        assert.match(JSON.stringify(refused.body), /health questionnaire/);
        assert.equal((await command({ ...previewCmd, action: "apply_form_questions", previewDigest: "0".repeat(64),
          customQuestions: [{ kind: "text", required: false, ...bad }] })).status, 400);
      }
      const preview = await command(previewCmd);
      assert.equal(preview.status, 200);
      const fp = preview.body.formPreview;
      assert.equal(fp.template.version, 2);
      assert.equal(fp.template.fields.at(-1).key, "org_1");
      assert.deepEqual(fp.added, ["Which office do you report to?"]);
      assert.ok(fp.inProgressDrafts >= 1 && fp.submittedCopies >= 1);
      assert.equal(preview.body.workspace.formTemplates.find((t: any) => t.category === "induction").version, 1, "preview must not apply");
      const applyCmd = { ...previewCmd, action: "apply_form_questions", previewDigest: fp.digest };
      assert.equal((await command({ ...applyCmd, previewDigest: "0".repeat(64) })).status, 409);
      assert.equal((await command({ ...applyCmd, customQuestions: [{ ...questions[0], required: false }] })).status, 409);
      assert.equal((await command(applyCmd, "portal-staff")).status, 403);
      const applied = await command(applyCmd);
      assert.equal(applied.status, 200);
      assert.equal((await command({ ...applyCmd })).status, 409, "a stale preview cannot be applied twice");
      const v2 = applied.body.workspace.formTemplates.find((t: any) => t.category === "induction");
      assert.equal(v2.version, 2);
      assert.equal(v2.fields.at(-1).label, "Which office do you report to?");
      const inductionItem = (await call("GET", "/staff-portal/hr", undefined, "portal-staff")).body.items
        .find((i: any) => i.title === "Synthetic online induction");
      assert.equal(inductionItem.formDraft.template.version, 1, "an in-progress draft keeps its version");
      assert.equal(inductionItem.formSubmissions[0].template.version, 1, "submitted copies keep their question snapshot");
      const inductionAnswers = inductionItem.formDraft.answers;
      const keepDraft = await command({ action: "save_form", id: inductionItem.id, revision: inductionItem.revision, formTemplateVersion: 1,
        formAnswers: inductionAnswers, formDeclaration: false }, "portal-staff");
      assert.equal(keepDraft.status, 200);
      const kept = keepDraft.body.workspace.items.find((i: any) => i.id === inductionItem.id);
      assert.equal(kept.formDraft.template.version, 1);
      const switched = await command({ action: "submit_form", id: kept.id, revision: kept.revision, formTemplateVersion: 2,
        formAnswers: { ...inductionAnswers, org_1: "South" }, formDeclaration: true }, "portal-staff");
      assert.equal(switched.status, 200);
      const switchedItem = switched.body.workspace.items.find((i: any) => i.id === kept.id);
      assert.equal(switchedItem.formSubmissions.at(-1).template.version, 2);
      assert.equal(switchedItem.formSubmissions[0].template.version, 1);
      assert.equal((await command({ action: "save_form", id: switchedItem.id, revision: switchedItem.revision, formTemplateVersion: 1,
        formAnswers: inductionAnswers }, "portal-staff")).status, 409, "submitted forms are locked");
      // Manager download of explicitly selected submitted forms only.
      const exportBody = { personId: staffPerson.id, itemIds: [switchedItem.id], includeEarlierCopies: false };
      assert.equal((await call("POST", "/staff-portal/hr/form-export", exportBody, "portal-staff")).status, 403);
      assert.equal((await call("POST", "/staff-portal/hr/form-export", exportBody, null, formToken)).status, 403);
      assert.equal((await call("POST", "/staff-portal/hr/form-export", { ...exportBody, itemIds: [] })).status, 400);
      assert.equal((await call("POST", "/staff-portal/hr/form-export", { ...exportBody, itemIds: [applicantContact.id] })).status, 404,
        "items must belong to the selected person");
      const unsubmitted = (await call("GET", "/staff-portal/hr")).body.items.find((i: any) => i.personId === staffPerson.id && !i.formSubmissions.length);
      assert.equal((await call("POST", "/staff-portal/hr/form-export", { ...exportBody, itemIds: [unsubmitted.id] })).status, 400);
      const latestOnly = await call("POST", "/staff-portal/hr/form-export", exportBody);
      assert.equal(latestOnly.status, 200);
      assert.equal(latestOnly.body.forms.length, 1);
      assert.equal(latestOnly.body.forms[0].submissions.length, 1);
      assert.equal(latestOnly.body.forms[0].submissions[0].template.version, 2);
      assert.equal(latestOnly.body.forms[0].totalSubmissions, 2);
      assert.equal(latestOnly.body.forms[0].status, "awaiting_verification");
      assert.equal(latestOnly.body.forms[0].verifiedBy, null);
      const exportText = JSON.stringify(latestOnly.body);
      for (const secret of ["formDraft", "Private synthetic health canary", "Applicant private canary", "responseText", "documents", "history"])
        assert.equal(exportText.includes(secret), false, `export must not include ${secret}`);
      const allCopies = await call("POST", "/staff-portal/hr/form-export", { ...exportBody, includeEarlierCopies: true });
      assert.deepEqual(allCopies.body.forms[0].submissions.map((s: any) => s.template.version), [1, 2]);
      const audited = (await call("GET", "/staff-portal/hr")).body.people.find((p: any) => p.id === staffPerson.id);
      assert.equal(audited.history.filter((h: any) => h.action === "export_forms").length, 2);
      assert.ok(!(await call("GET", "/staff-portal/hr", undefined, "portal-staff")).body.people[0].history.some((h: any) => h.action === "export_forms"));
      await tx.update(usersTable).set({ role: "staff" }).where(eq(usersTable.id, "portal-manager"));
      assert.equal((await command({ ...invite, requestId: randomUUID(), email: "new@portal-test.invalid" })).status, 403);
      assert.equal((await call("GET", `/staff-portal/health-forms/${id}`)).status, 404);
    } finally {
      await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
      for (const m of [uploadMock, readMock, scanMock, unchangedMock, removeMock]) m?.mock.restore();
      transactionMock.mock.restore();
    }
  });
});

test("edit_item preserves status and verification when only expiryDate changes, and resets when title changes", async () => {
  await db.transaction(async (tx) => {
    const tables = [
      "users", "personnel", "personnel_references", "personnel_items",
      "personnel_documents", "personnel_commands", "personnel_form_versions",
    ];
    for (const name of tables) await tx.execute(sql.raw(`CREATE TEMP TABLE "${name}" (LIKE public."${name}" INCLUDING ALL) ON COMMIT DROP`));
    await tx.execute(sql`SET LOCAL search_path TO pg_temp`);
    for (const name of ["personnel", "personnel_references", "personnel_items"]) {
      await tx.execute(sql.raw(`CREATE TEMP SEQUENCE "${name}_edit_test_seq" START 2000`));
      await tx.execute(sql.raw(`ALTER TABLE "${name}" ALTER COLUMN id SET DEFAULT nextval('${name}_edit_test_seq')`));
    }
    await tx.insert(usersTable).values([
      { id: "edit-mgr", role: "admin", staffCode: "TEST-EM", firstName: "Edit", lastName: "Manager", forcePasswordChange: "false" },
      { id: "edit-staff", role: "staff", staffCode: "TEST-ES", firstName: "Edit", lastName: "Staff", forcePasswordChange: "false" },
    ]);
    const transactionMock = mock.method(db, "transaction", async (work: (connection: typeof tx) => Promise<unknown>) => tx.transaction(work));
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      const id = req.get("x-test-user");
      req.user = id ? { id, role: id === "edit-mgr" ? "admin" : "staff" } as Express.User : undefined;
      req.isAuthenticated = (() => !!req.user) as typeof req.isAuthenticated;
      next();
    });
    app.use(router);
    const server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => server.once("listening", resolve));
    const address = server.address() as { port: number };
    const url = `http://127.0.0.1:${address.port}`;
    async function call(method: string, path: string, body?: unknown, user = "edit-mgr") {
      const response = await fetch(url + path, {
        method,
        headers: {
          "x-test-user": user,
          ...(body === undefined ? {} : { "Content-Type": "application/json" }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      const text = await response.text();
      return { status: response.status, body: (text.startsWith("{") || text.startsWith("[") ? JSON.parse(text) : text) as any };
    }
    const command = (data: Record<string, unknown>, user = "edit-mgr") =>
      call("POST", "/staff-portal/hr", { requestId: randomUUID(), ...data }, user);

    try {
      const ws = await call("GET", "/staff-portal/hr");
      assert.equal(ws.status, 200);
      const staffPerson = ws.body.people.find((p: any) => p.userId === "edit-staff");
      assert.ok(staffPerson);

      const created = await command({
        action: "create_item",
        personId: staffPerson.id,
        title: "Passport check",
        category: "identity",
        phase: "recruitment",
        instructions: "Provide passport copy",
        policyVersion: "v1",
      });
      assert.equal(created.status, 200);
      const item = created.body.workspace.items.find((i: any) => i.title === "Passport check");

      const saved = await command({
        action: "save_item",
        id: item.id,
        revision: item.revision,
        responseText: "Passport provided",
        acknowledgedVersion: "v1",
      }, "edit-staff");
      assert.equal(saved.status, 200);
      const received = saved.body.workspace.items.find((i: any) => i.id === item.id);
      assert.equal(received.status, "received");

      const editedReceived = await command({
        action: "edit_item",
        id: received.id,
        revision: received.revision,
        title: "Passport check",
        category: "identity",
        phase: "recruitment",
        instructions: "Provide passport copy",
        policyVersion: "v1",
        expiryDate: "2030-05-01",
      });
      assert.equal(editedReceived.status, 200);
      const afterReceived = editedReceived.body.workspace.items.find((i: any) => i.id === item.id);
      assert.equal(afterReceived.status, "received", "editing only expiryDate preserves received status");
      assert.equal(afterReceived.expiryDate, "2030-05-01");
      assert.equal(afterReceived.acknowledgedVersion, "v1");
      assert.equal(afterReceived.revision, received.revision + 1);

      const verified = await command({
        action: "review_item",
        id: afterReceived.id,
        revision: afterReceived.revision,
        status: "verified",
        notes: "Passport checked in person",
      });
      assert.equal(verified.status, 200);
      const verifiedItem = verified.body.workspace.items.find((i: any) => i.id === item.id);
      assert.equal(verifiedItem.status, "verified");
      assert.equal(verifiedItem.verifiedBy, "edit-mgr");
      assert.ok(verifiedItem.verifiedAt);

      const editedVerified = await command({
        action: "edit_item",
        id: verifiedItem.id,
        revision: verifiedItem.revision,
        title: "  Passport check  ",
        category: "identity",
        phase: "recruitment",
        instructions: "Provide passport copy",
        policyVersion: "v1",
        expiryDate: "2031-06-15",
      });
      assert.equal(editedVerified.status, 200);
      const afterVerified = editedVerified.body.workspace.items.find((i: any) => i.id === item.id);
      assert.equal(afterVerified.status, "verified", "editing only expiryDate preserves verified status");
      assert.equal(afterVerified.verifiedBy, "edit-mgr");
      assert.equal(afterVerified.verifiedAt, verifiedItem.verifiedAt);
      assert.equal(afterVerified.acknowledgedVersion, "v1");
      assert.equal(afterVerified.expiryDate, "2031-06-15");

      const renamed = await command({
        action: "edit_item",
        id: afterVerified.id,
        revision: afterVerified.revision,
        title: "Passport and ID check",
        category: "identity",
        phase: "recruitment",
        instructions: "Provide passport copy",
        policyVersion: "v1",
        expiryDate: "2031-06-15",
      });
      assert.equal(renamed.status, 200);
      const afterRename = renamed.body.workspace.items.find((i: any) => i.id === item.id);
      assert.equal(afterRename.status, "requested", "changing title resets status to requested");
      assert.equal(afterRename.verifiedBy, null);
      assert.equal(afterRename.verifiedAt, null);
      assert.equal(afterRename.acknowledgedVersion, "");
    } finally {
      await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
      transactionMock.mock.restore();
    }
  });
});
