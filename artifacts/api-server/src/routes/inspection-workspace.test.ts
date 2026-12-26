import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { eq } from "drizzle-orm";
import { db, usersTable, kloesTable, auditsTable, auditFindingsTable,
  actionsTable, actionProposalsTable, documentsTable } from "@workspace/db";
import { close, listen, request } from "../test/authenticated-request";
import { currentReviewSources } from "./action-proposals";
import { SERVICE_CONSENT_VERSION } from "../lib/serviceReview";

test("AI gap drafts require a current consented, source-hashed review", () => {
  const question = { id: 123, kloeId: 22, questionText: "Synthetic safety question" };
  const source = { ref: "evidence:55", hash: "source-hash", label: "Evidence", href: "/evidence" };
  const snapshot = { fingerprint: "current", inventory: [source] };
  const review = {
    enabled: 1, consentVersion: SERVICE_CONSENT_VERSION, status: "ready", fingerprint: "current",
    included: [source], findings: [{
      type: "missing_evidence" as const, summary: "Synthetic cited gap",
      sourceRefs: [source.ref], kloeQuestionId: question.id,
    }],
  };
  assert.equal(currentReviewSources(review, snapshot, [question]).length, 1);
  assert.deepEqual(currentReviewSources({ ...review, enabled: 0 }, snapshot, [question]), []);
  assert.deepEqual(currentReviewSources({ ...review, status: "failed" }, snapshot, [question]), []);
  assert.deepEqual(currentReviewSources(review, { ...snapshot, fingerprint: "new" }, [question]), []);
  assert.deepEqual(currentReviewSources({ ...review, included: [] }, snapshot, [question]), []);
  assert.deepEqual(currentReviewSources({ ...review, findings: [{
    ...review.findings[0], sourceRefs: ["invented:55"],
  }] }, snapshot, [question]), []);
});

test("manager inspection findings link real actions; proposals survive reload, dismissal and stale edits", async () => {
  const tag = randomUUID();
  const manager = `inspection-manager-${tag}`, staff = `inspection-staff-${tag}`;
  await db.insert(usersTable).values([{ id: manager, role: "admin" }, { id: staff, role: "staff" }]);
  const [kloe] = await db.select().from(kloesTable).limit(1);
  assert.ok(kloe, "Seeded KLOEs required for inspection mapping");
  const server = await listen();
  let auditId = 0, findingId = 0, docId = 0;
  const managerRequest = (method: string, path: string, body?: object) =>
    request(server, method, path, "admin", body, manager);
  try {
    assert.equal((await request(server, "POST", "/audits", "staff", { title: "No" }, staff)).status, 403);
    assert.equal((await managerRequest("POST", "/audits", { title: "No", auditDate: "2026-01-01",
      inspectionType: "unverified" })).status, 400);
    const doc = await db.insert(documentsTable).values({ fileName: `Synthetic ${tag}.pdf`,
      fileSize: 40, contentType: "application/pdf", objectPath: `test/${tag}` }).returning();
    docId = doc[0].id;
    const created = await managerRequest("POST", "/audits", { title: `Synthetic audit ${tag}`,
      auditDate: "2026-01-02", inspectionType: "mock", reportDocumentId: docId });
    assert.equal(created.status, 201);
    const audit = created.body as { id: number; updatedAt: string; inspectionType: string; reportDocumentId: number };
    auditId = audit.id;
    assert.equal(audit.inspectionType, "mock");
    assert.equal(audit.reportDocumentId, docId);
    const edited = await managerRequest("PATCH", `/audits/${auditId}`, { updatedAt: audit.updatedAt,
      notes: `Synthetic summary ${tag}` });
    assert.equal(edited.status, 200);
    assert.equal((await managerRequest("PATCH", `/audits/${auditId}`, { updatedAt: audit.updatedAt,
      notes: "Overwriting stale edit" })).status, 409);
    const badEvidence = await managerRequest("POST", `/audits/${auditId}/findings`, {
      title: "False source", detail: "Document does not exist", kloeId: kloe.id, documentId: 987654321,
      findingType: "gap",
    });
    assert.equal(badEvidence.status, 400);
    const added = await managerRequest("POST", `/audits/${auditId}/findings`, {
      title: `Synthetic gap ${tag}`, detail: `Observed test gap ${tag}`, kloeId: kloe.id, documentId: docId,
      findingType: "gap",
    });
    assert.equal(added.status, 201);
    findingId = (added.body as { id: number }).id;
    assert.equal((await request(server, "GET", `/audits/${auditId}/findings`, "staff", undefined, staff)).status, 403);
    const strength = await managerRequest("POST", `/audits/${auditId}/findings`, {
      title: `Synthetic strength ${tag}`, detail: `Positive observation ${tag}`,
      kloeId: kloe.id, findingType: "strength",
    });
    assert.equal(strength.status, 201);
    const first = await managerRequest("GET", "/action-proposals");
    assert.equal(first.status, 200);
    assert.equal((first.body as Array<{ sourceKey: string }>).some(p =>
      p.sourceKey === `audit-finding:${(strength.body as { id: number }).id}`), false,
      "A strength must never fabricate a gap or action proposal");
    const linkedGap = await managerRequest("POST", `/audits/${auditId}/findings`, {
      title: `Already tracked ${tag}`, detail: `Observed linked test gap ${tag}`,
      kloeId: kloe.id, findingType: "gap",
    });
    assert.equal(linkedGap.status, 201);
    const linkedId = (linkedGap.body as { id: number }).id;
    assert.equal((await managerRequest("POST", `/audits/${auditId}/findings/${linkedId}`, {
      title: "Must confirm owner and deadline",
    })).status, 400);
    assert.equal((await managerRequest("POST", `/audits/${auditId}/findings/${linkedId}`, {
      title: `Existing action ${tag}`, assignee: "Manager", dueDate: "2027-04-01",
    })).status, 201);
    const linkedProposals = await managerRequest("GET", "/action-proposals");
    assert.equal((linkedProposals.body as Array<{ sourceKey: string }>).some(p =>
      p.sourceKey === `audit-finding:${linkedId}`), false, "Existing linked actions prevent duplicate drafts");
    let proposal = (first.body as Array<{ id: number; status: string; sourceHash: string;
      sourceKey: string; sourceRefs: string }>).find(p => p.sourceKey === `audit-finding:${findingId}`);
    assert.ok(proposal);
    assert.equal(proposal.status, "proposed");
    const originalHash = proposal.sourceHash;
    assert.deepEqual(proposal.sourceRefs, [`audit-finding:${findingId}`]);
    const again = await managerRequest("GET", "/action-proposals");
    assert.equal((again.body as Array<{ sourceKey: string }>).filter(p =>
      p.sourceKey === `audit-finding:${findingId}`).length, 1);
    assert.equal((await request(server, "POST", `/action-proposals/${proposal.id}/decision`, "staff",
      { decision: "accept", sourceHash: proposal.sourceHash }, staff)).status, 403);
    assert.equal((await managerRequest("POST", `/action-proposals/${proposal.id}/decision`,
      { decision: "accept", sourceHash: proposal.sourceHash, title: "Missing owner" })).status, 400);
    const original = added.body as { updatedAt: string };
    const changed = await managerRequest("PATCH", `/audits/${auditId}/findings/${findingId}`, {
      updatedAt: original.updatedAt, detail: `Updated observed gap ${tag}`,
    });
    assert.equal(changed.status, 200);
    assert.equal((await managerRequest("POST", `/action-proposals/${proposal.id}/decision`, {
      decision: "accept", sourceHash: proposal.sourceHash, title: "Approve", assignee: "Manager",
      dueDate: "2027-04-01",
    })).status, 409, "Old source fingerprint must not create an active action");
    const fresh = await managerRequest("GET", "/action-proposals");
    proposal = (fresh.body as Array<{ id: number; sourceKey: string; sourceHash: string;
      status: string; sourceRefs: string }>).find(p => p.sourceKey === `audit-finding:${findingId}`);
    assert.ok(proposal);
    assert.notEqual(proposal.sourceHash, originalHash);
    const approved = await managerRequest("POST", `/action-proposals/${proposal.id}/decision`, {
      decision: "accept", sourceHash: proposal.sourceHash, title: `Approved test action ${tag}`,
      assignee: "Manager", dueDate: "2027-04-01", priority: "High",
    });
    assert.equal(approved.status, 200);
    assert.equal((approved.body as { status: string }).status, "accepted");
    assert.equal((await managerRequest("POST", `/action-proposals/${proposal.id}/decision`, {
      decision: "accept", sourceHash: proposal.sourceHash, title: "Duplicate",
      assignee: "Manager", dueDate: "2027-04-01",
    })).status, 409);
    const finding = await managerRequest("GET", `/audits/${auditId}/findings`);
    const linked = (finding.body as Array<{ id: number; actions: Array<{ id: number; status: string }> }>).find(f => f.id === findingId);
    assert.equal(linked?.actions.length, 1);
    assert.equal(linked.actions[0].status, "Not Started");
    const actions = await managerRequest("GET", "/actions");
    assert.ok((actions.body as Array<{ id: number; auditId: number }>).some(a =>
      a.id === linked.actions[0].id && a.auditId === auditId));
    const after = await managerRequest("GET", "/action-proposals");
    assert.equal((after.body as Array<{ sourceKey: string; status: string }>).find(p =>
      p.sourceKey === `audit-finding:${findingId}`)?.status, "accepted");
    assert.equal((after.body as Array<{ sourceKey: string }>).filter(p =>
      p.sourceKey === `audit-finding:${findingId}`).length, 1);
    const extra = await managerRequest("POST", `/audits/${auditId}/findings`, {
      title: `Dismiss gap ${tag}`, detail: `Another test gap ${tag}`, kloeId: kloe.id, findingType: "gap",
    });
    const extraId = (extra.body as { id: number }).id;
    const listed = await managerRequest("GET", "/action-proposals");
    const dismiss = (listed.body as Array<{ id: number; sourceKey: string; sourceHash: string }>).find(p =>
      p.sourceKey === `audit-finding:${extraId}`);
    assert.ok(dismiss);
    assert.equal((await managerRequest("POST", `/action-proposals/${dismiss.id}/decision`, {
      decision: "dismiss", sourceHash: dismiss.sourceHash,
    })).status, 200);
    assert.equal((await managerRequest("GET", "/action-proposals")).status, 200);
    assert.equal(((await managerRequest("GET", "/action-proposals")).body as Array<{ id: number; status: string }>)
      .find(p => p.id === dismiss.id)?.status, "dismissed");
  } finally {
    await db.delete(actionProposalsTable).where(eq(actionProposalsTable.auditFindingId, findingId));
    if (auditId) {
      const ids = (await db.select({ id: auditFindingsTable.id }).from(auditFindingsTable)
        .where(eq(auditFindingsTable.auditId, auditId))).map(f => f.id);
      for (const id of ids) {
        await db.delete(actionsTable).where(eq(actionsTable.auditFindingId, id));
        await db.delete(actionProposalsTable).where(eq(actionProposalsTable.auditFindingId, id));
      }
      await db.delete(auditFindingsTable).where(eq(auditFindingsTable.auditId, auditId));
      await db.delete(auditsTable).where(eq(auditsTable.id, auditId));
    }
    if (docId) await db.delete(documentsTable).where(eq(documentsTable.id, docId));
    await close(server);
    await db.delete(usersTable).where(eq(usersTable.id, manager));
    await db.delete(usersTable).where(eq(usersTable.id, staff));
  }
});