import assert from "node:assert/strict";
import crypto from "node:crypto";
import test, { after, before } from "node:test";
import { eq } from "drizzle-orm";
import { db, monthlyAuditsTable, usersTable } from "@workspace/db";
import { close, listen, request as authenticatedRequest } from "../test/authenticated-request";

const managerId = `monthly-manager-${crypto.randomUUID()}`;
before(async () => {
  await db.insert(usersTable).values({ id: managerId, role: "admin" });
});
after(async () => {
  await db.delete(usersTable).where(eq(usersTable.id, managerId));
});
const request: typeof authenticatedRequest = (server, method, path, role, body, userId) =>
  authenticatedRequest(server, method, path, role, body, userId ?? (role === "admin" ? managerId : undefined));

test("monthly audits are manager-only and validate the month", async () => {
  const server = await listen();
  try {
    assert.equal((await request(server, "GET", "/monthly-audits", "none")).status, 401);
    assert.equal((await request(server, "GET", "/monthly-audits", "staff")).status, 403);
    assert.equal(
      (await request(server, "GET", "/monthly-audits/overview?month=2026-13", "admin")).status,
      400,
    );
    assert.equal(
      (
        await request(server, "POST", "/monthly-audits", "admin", {
          clientName: "Invalid month test",
          month: "2026-13",
        })
      ).status,
      400,
    );
  } finally {
    await close(server);
  }
});

test("monthly audit CRUD persists checklist defaults, rejects duplicates, and preserves manager sign-off", async () => {
  const server = await listen();
  const suffix = crypto.randomUUID().replaceAll("-", "").slice(0, 10);
  const clientName = `Monthly audit test ${suffix}`;
  let auditId: number | undefined;
  let sameNameDifferentClientId: number | undefined;
  let fallbackAuditId: number | undefined;

  try {
    const created = await request(server, "POST", "/monthly-audits", "admin", {
      clientName,
      clientIdentifier: `TEST-${suffix}`,
      month: "2026-09",
    });
    assert.equal(created.status, 201);
    auditId = (created.body as { id: number }).id;
    const createdBody = created.body as {
      status: string;
      checks: Array<{ status: string; section: string }>;
      actions: unknown[];
    };
    assert.equal(createdBody.status, "draft");
    assert.equal(createdBody.checks.length, 6);
    assert.equal(createdBody.checks.every((check) => check.status === "pending"), true);
    assert.equal(createdBody.checks.filter((check) => check.section === "care_logs").length, 3);
    assert.equal(createdBody.checks.filter((check) => check.section === "medication_records").length, 3);
    assert.deepEqual(createdBody.actions, []);

    const duplicate = await request(server, "POST", "/monthly-audits", "admin", {
      clientName,
      clientIdentifier: `TEST-${suffix}`,
      month: "2026-09",
    });
    assert.equal(duplicate.status, 400);

    const duplicateIdentifier = await request(server, "POST", "/monthly-audits", "admin", {
      clientName: `Different name ${suffix}`,
      clientIdentifier: `TEST-${suffix}`,
      month: "2026-09",
    });
    assert.equal(duplicateIdentifier.status, 400);

    const differentClient = await request(server, "POST", "/monthly-audits", "admin", {
      clientName,
      clientIdentifier: `OTHER-${suffix}`,
      month: "2026-09",
    });
    assert.equal(differentClient.status, 201);
    sameNameDifferentClientId = (differentClient.body as { id: number }).id;

    const fallbackClient = await request(server, "POST", "/monthly-audits", "admin", {
      clientName: `Fallback client ${suffix}`,
      month: "2026-09",
    });
    assert.equal(fallbackClient.status, 201);
    fallbackAuditId = (fallbackClient.body as { id: number }).id;
    const fallbackDuplicate = await request(server, "POST", "/monthly-audits", "admin", {
      clientName: `Fallback client ${suffix}`,
      month: "2026-09",
    });
    assert.equal(fallbackDuplicate.status, 400);

    const invalidAction = await request(
      server,
      "POST",
      `/monthly-audits/${auditId}/actions`,
      "admin",
      { checkId: createdBody.checks[0] ? 1 : 0, title: "Missing owner", deadline: "2026-09-20" },
    );
    assert.equal(invalidAction.status, 400);

    const detail = await request(server, "GET", `/monthly-audits/${auditId}`, "admin");
    assert.equal(detail.status, 200);
    const checks = (detail.body as { checks: Array<{ id: number; status: string }> }).checks;
    assert.equal(checks.length, 6);
    const invalidDeadline = await request(
      server,
      "POST",
      `/monthly-audits/${auditId}/actions`,
      "admin",
      {
        checkId: checks[0].id,
        title: "Invalid deadline",
        owner: "Test Manager",
        deadline: "2026-02-30",
      },
    );
    assert.equal(invalidDeadline.status, 400);

    const firstCheck = await request(
      server,
      "PATCH",
      `/monthly-audits/${auditId}/checks/${checks[0].id}`,
      "admin",
      { status: "concern", notes: "The visit note was incomplete." },
    );
    assert.equal(firstCheck.status, 200);

    const premature = await request(
      server,
      "POST",
      `/monthly-audits/${auditId}/signoff`,
      "admin",
      {},
    );
    assert.equal(premature.status, 400);
    assert.match((premature.body as { error: string }).error, /answer every checklist item/);

    const action = await request(
      server,
      "POST",
      `/monthly-audits/${auditId}/actions`,
      "admin",
      {
        checkId: checks[0].id,
        title: "Review incomplete visit note",
        owner: "Test Manager",
        deadline: "2026-09-20",
      },
    );
    assert.equal(action.status, 201);
    const actionId = (action.body as { id: number }).id;
    assert.equal((action.body as { completed: boolean }).completed, false);

    for (const check of checks.slice(1)) {
      const answered = await request(
        server,
        "PATCH",
        `/monthly-audits/${auditId}/checks/${check.id}`,
        "admin",
        { status: "pass", notes: "Reviewed for the test." },
      );
      assert.equal(answered.status, 200);
    }

    const signedOff = await request(
      server,
      "POST",
      `/monthly-audits/${auditId}/signoff`,
      "admin",
      {},
      managerId,
    );
    assert.equal(signedOff.status, 200);
    const signedBody = signedOff.body as {
      status: string;
      signedOffById: string | null;
      signedOffByName: string | null;
      signedOffAt: string | null;
    };
    assert.equal(signedBody.status, "completed");
    assert.equal(signedBody.signedOffById, managerId);
    assert.equal(signedBody.signedOffByName, "Test Manager");
    assert.ok(signedBody.signedOffAt);

    const editedAction = await request(
      server,
      "PATCH",
      `/monthly-audits/${auditId}/actions/${actionId}`,
      "admin",
      { completed: true },
    );
    assert.equal(editedAction.status, 200);
    const reopened = await request(server, "GET", `/monthly-audits/${auditId}`, "admin");
    assert.equal((reopened.body as { status: string }).status, "in_progress");
    assert.equal((reopened.body as { signedOffAt: string | null }).signedOffAt, null);

    const overview = await request(
      server,
      "GET",
      `/monthly-audits/overview?month=2026-09&search=${encodeURIComponent(clientName)}`,
      "admin",
    );
    assert.equal(overview.status, 200);
    const overviewBody = overview.body as {
      totalAudits: number;
      inProgressCount: number;
      outstandingActionCount: number;
    };
    assert.equal(overviewBody.totalAudits, 2);
    assert.equal(overviewBody.inProgressCount, 1);
    assert.equal(overviewBody.outstandingActionCount, 0);

    const identifierSearch = await request(
      server,
      "GET",
      `/monthly-audits/overview?month=2026-09&search=${encodeURIComponent(`TEST-${suffix}`)}`,
      "admin",
    );
    assert.equal(identifierSearch.status, 200);
    assert.equal(
      (identifierSearch.body as { totalAudits: number }).totalAudits,
      1,
      "search should match the client identifier as well as the name",
    );

    assert.equal((await request(server, "DELETE", `/monthly-audits/${auditId}`, "admin")).status, 204);
    auditId = undefined;
    assert.equal(
      (await request(server, "DELETE", `/monthly-audits/${sameNameDifferentClientId}`, "admin")).status,
      204,
    );
    sameNameDifferentClientId = undefined;
    assert.equal(
      (await request(server, "DELETE", `/monthly-audits/${fallbackAuditId}`, "admin")).status,
      204,
    );
    fallbackAuditId = undefined;
  } finally {
    if (auditId !== undefined) {
      await db.delete(monthlyAuditsTable).where(eq(monthlyAuditsTable.id, auditId));
    }
    if (sameNameDifferentClientId !== undefined) {
      await db
        .delete(monthlyAuditsTable)
        .where(eq(monthlyAuditsTable.id, sameNameDifferentClientId));
    }
    if (fallbackAuditId !== undefined) {
      await db.delete(monthlyAuditsTable).where(eq(monthlyAuditsTable.id, fallbackAuditId));
    }
    await close(server);
  }
});

test("parent locking prevents concurrent checklist edits from leaving a false completed sign-off", async () => {
  const server = await listen();
  const suffix = crypto.randomUUID().replaceAll("-", "").slice(0, 10);
  let auditId: number | undefined;

  try {
    const created = await request(server, "POST", "/monthly-audits", "admin", {
      clientName: `Concurrent monthly audit ${suffix}`,
      clientIdentifier: `CONCURRENT-${suffix}`,
      month: "2026-10",
    });
    assert.equal(created.status, 201);
    auditId = (created.body as { id: number }).id;
    const checks = (created.body as { checks: Array<{ id: number }> }).checks;

    for (const check of checks) {
      const answered = await request(
        server,
        "PATCH",
        `/monthly-audits/${auditId}/checks/${check.id}`,
        "admin",
        { status: "pass", notes: "Reviewed before concurrent mutation." },
      );
      assert.equal(answered.status, 200);
    }

    const [signoff, concurrentEdit] = await Promise.all([
      request(server, "POST", `/monthly-audits/${auditId}/signoff`, "admin", {}),
      request(
        server,
        "PATCH",
        `/monthly-audits/${auditId}/checks/${checks[0].id}`,
        "admin",
        { status: "concern", notes: "Concurrent concern discovered." },
      ),
    ]);
    assert.ok(signoff.status === 200 || signoff.status === 400);
    assert.equal(concurrentEdit.status, 200);

    const finalDetail = await request(server, "GET", `/monthly-audits/${auditId}`, "admin");
    assert.equal(finalDetail.status, 200);
    const finalBody = finalDetail.body as {
      status: string;
      signedOffAt: string | null;
      checks: Array<{ status: string }>;
    };
    const hasConcern = finalBody.checks.some((check) => check.status === "concern");
    assert.equal(
      finalBody.status === "completed" && hasConcern,
      false,
      "a concern must never coexist with a completed sign-off",
    );
    if (hasConcern) {
      assert.equal(finalBody.status, "in_progress");
      assert.equal(finalBody.signedOffAt, null);
    }
  } finally {
    if (auditId !== undefined) {
      await db.delete(monthlyAuditsTable).where(eq(monthlyAuditsTable.id, auditId));
    }
    await close(server);
  }
});