import assert from "node:assert/strict";
import test, { mock } from "node:test";
import { sql } from "drizzle-orm";
import { db, domainsTable, kloeQuestionsTable, kloesTable, questionnairesTable, usersTable } from "@workspace/db";
import { close, listen, request } from "../test/authenticated-request";

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

async function withIsolatedTables(work: (ctx: {
  tx: Transaction;
  server: Awaited<ReturnType<typeof listen>>;
}) => Promise<void>) {
  const tables = [
    "users", "domains", "kloes", "kloe_questions", "evidence", "actions",
    "audit_findings", "readiness_reports", "questionnaires", "questionnaire_answers",
    "questionnaire_evidence_files", "care_clients", "care_client_assignments", "visit_spot_checks",
    "audits", "responsive_care", "manager_data_reviews",
  ];
  await db.transaction(async (tx) => {
    for (const table of tables) {
      await tx.execute(sql.raw(`CREATE TEMP TABLE "${table}" (LIKE public."${table}" INCLUDING DEFAULTS) ON COMMIT DROP`));
    }
    await tx.execute(sql`SET LOCAL search_path TO pg_temp`);
    await tx.insert(usersTable).values([
      { id: "synthetic-admin", role: "admin" },
      { id: "synthetic-staff", role: "staff" },
    ]);
    await tx.insert(domainsTable).values({ id: 1, name: "Safe", description: "Synthetic domain" });
    await tx.insert(kloesTable).values({ id: 1, domainId: 1, code: "S1", question: "Synthetic KLOE" });
    await tx.insert(kloeQuestionsTable).values({ id: 1, kloeId: 1, questionText: "Synthetic question", sortOrder: 1 });
    await tx.insert(questionnairesTable).values({
      id: 1,
      kloeId: 1,
      status: "in_progress",
      shareToken: "0123456789abcdef0123456789abcdef",
    });

    let txQueue = Promise.resolve();
    const mocks = [
      mock.method(db, "select", tx.select.bind(tx)),
      mock.method(db, "insert", tx.insert.bind(tx)),
      mock.method(db, "update", tx.update.bind(tx)),
      mock.method(db, "delete", tx.delete.bind(tx)),
      mock.method(db, "transaction", (async (fn: (t: Transaction) => Promise<unknown>) => {
        const result = txQueue.then(() => fn(tx));
        txQueue = result.then(() => undefined, () => undefined);
        return result;
      }) as typeof db.transaction),
    ];
    const server = await listen();
    try {
      await work({ tx, server });
    } finally {
      await close(server);
      mocks.reverse().forEach((m) => m.mock.restore());
    }
  });
}

test("domains, kloes, evidence, actions, and visit-mentor routes enforce 401/403 while keeping staff routes accessible", async () => {
  await withIsolatedTables(async ({ server }) => {
    const lockedRoutes: Array<{ method: string; path: string; body?: unknown; adminOk: (status: number) => boolean }> = [
      { method: "GET", path: "/domains", adminOk: (s) => s === 200 },
      { method: "GET", path: "/domains/1", adminOk: (s) => s === 200 },
      { method: "GET", path: "/kloes", adminOk: (s) => s === 200 },
      { method: "GET", path: "/kloes/readiness-reports", adminOk: (s) => s === 200 },
      { method: "GET", path: "/kloes/1", adminOk: (s) => s === 200 },
      { method: "PATCH", path: "/kloes/1", body: { rating: "Good" }, adminOk: (s) => s === 200 },
      { method: "POST", path: "/kloes/999999/suggest-rating", adminOk: (s) => s === 404 },
      { method: "POST", path: "/kloes/999999/suggest-actions", adminOk: (s) => s === 404 },
      { method: "POST", path: "/kloes/suggest-overall-rating", adminOk: (s) => s !== 401 && s !== 403 },
      { method: "GET", path: "/evidence", adminOk: (s) => s === 200 },
      { method: "POST", path: "/evidence", body: { kloeId: 1, title: "Synthetic", description: "Test", evidenceType: "Other" }, adminOk: (s) => s === 201 },
      { method: "PATCH", path: "/evidence/999999", body: { title: "Updated" }, adminOk: (s) => s === 404 },
      { method: "DELETE", path: "/evidence/999999", adminOk: (s) => s === 404 },
      { method: "GET", path: "/actions", adminOk: (s) => s === 200 },
      { method: "POST", path: "/actions", body: { kloeId: 1, title: "Synthetic", priority: "Low", status: "Not Started" }, adminOk: (s) => s === 201 },
      { method: "POST", path: "/actions/bulk", body: { actions: [{ kloeId: 1, title: "Bulk", priority: "Low", status: "Not Started" }] }, adminOk: (s) => s === 201 },
      { method: "PATCH", path: "/actions/999999", body: { status: "Completed" }, adminOk: (s) => s === 404 },
      { method: "DELETE", path: "/actions/999999", adminOk: (s) => s === 404 },
      // Invalid body must still return 403 for non-manager staff (not 400)!
      { method: "PATCH", path: "/auth/staff/synthetic-staff/visit-mentor", body: { invalid: true }, adminOk: (s) => s === 400 },
      { method: "PATCH", path: "/auth/staff/synthetic-staff/visit-mentor", body: { isVisitMentor: true }, adminOk: (s) => s === 200 },
      // CQC Self-Assessment logged-in routes (manager-only)
      { method: "GET", path: "/kloe-questions", adminOk: (s) => s === 200 },
      { method: "GET", path: "/questionnaires", adminOk: (s) => s === 200 },
      { method: "POST", path: "/questionnaires", body: { kloeId: 1, title: "New Synthetic" }, adminOk: (s) => s === 201 },
      { method: "GET", path: "/questionnaires/1", adminOk: (s) => s === 200 },
      { method: "PATCH", path: "/questionnaires/1", body: { notes: "Updated" }, adminOk: (s) => s === 200 },
      { method: "PUT", path: "/questionnaires/1/answers", body: { answers: [{ questionId: 1, response: "fully_met" }] }, adminOk: (s) => s === 200 },
      { method: "GET", path: "/questionnaires/1/evidence-files", adminOk: (s) => s === 200 },
      { method: "POST", path: "/questionnaires/1/evidence-files", body: { questionId: 1, objectPath: "/objects/test", fileName: "test.pdf", fileType: "application/pdf", fileSize: 10 }, adminOk: (s) => s === 200 },
      { method: "GET", path: "/questionnaires/1/evidence-files/999999/download-url", adminOk: (s) => s === 404 },
      { method: "DELETE", path: "/questionnaires/1/evidence-files/999999", adminOk: (s) => s === 404 },
      { method: "DELETE", path: "/questionnaires/999999", adminOk: (s) => s === 404 },
      // Data Review routes (manager-only)
      { method: "GET", path: "/data-review", adminOk: (s) => s === 200 },
      { method: "POST", path: "/data-review/action/999999/decision", body: { decision: "archived" }, adminOk: (s) => s === 404 },
    ];

    for (const route of lockedRoutes) {
      const unauth = await request(server, route.method, route.path, "none", route.body);
      assert.equal(unauth.status, 401, `${route.method} ${route.path} should return 401 unauthenticated`);

      const staff = await request(server, route.method, route.path, "staff", route.body, "synthetic-staff");
      assert.equal(staff.status, 403, `${route.method} ${route.path} should return 403 for non-manager staff`);

      // Skip calling OpenAI in suggest-overall-rating during admin check; all other routes hit handler cleanly.
      if (route.path !== "/kloes/suggest-overall-rating") {
        const admin = await request(server, route.method, route.path, "admin", route.body, "synthetic-admin");
        assert.ok(route.adminOk(admin.status), `${route.method} ${route.path} should succeed for manager (got ${admin.status})`);
      }
    }

    // Confirm public questionnaire share-token routes remain open without login or manager role.
    const validToken = "0123456789abcdef0123456789abcdef";
    const pubGetUnauth = await request(server, "GET", `/questionnaires/public/${validToken}`, "none");
    assert.equal(pubGetUnauth.status, 200, "GET /questionnaires/public/:token must work unauthenticated with valid token");
    const pubGetStaff = await request(server, "GET", `/questionnaires/public/${validToken}`, "staff", undefined, "synthetic-staff");
    assert.equal(pubGetStaff.status, 200, "GET /questionnaires/public/:token must work for non-manager staff with valid token");
    const pubGetInvalid = await request(server, "GET", "/questionnaires/public/nonexistent-token", "none");
    assert.equal(pubGetInvalid.status, 404, "GET /questionnaires/public/:token must return 404 for unknown token");
    const pubPutUnauth = await request(server, "PUT", `/questionnaires/public/${validToken}/answers`, "none", {
      answers: [{ questionId: 1, response: "partially_met", evidenceNotes: "Synthetic public response" }],
    });
    assert.equal(pubPutUnauth.status, 200, "PUT /questionnaires/public/:token/answers must work unauthenticated with valid token");

    // Confirm staff-accessible routes mounted after domains/kloes/evidence/actions still work for non-manager staff.
    const staffClients = await request(server, "GET", "/clients", "staff", undefined, "synthetic-staff");
    assert.equal(staffClients.status, 200, "GET /clients must remain accessible to non-manager staff");

    const staffAuthUser = await request(server, "GET", "/auth/user", "staff", undefined, "synthetic-staff");
    assert.equal(staffAuthUser.status, 200, "GET /auth/user must remain accessible to non-manager staff");
  });
});
