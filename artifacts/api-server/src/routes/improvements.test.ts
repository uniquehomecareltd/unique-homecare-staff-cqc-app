import assert from "node:assert/strict";
import crypto from "node:crypto";
import test, { after, before } from "node:test";
import { eq } from "drizzle-orm";
import {
  db,
  evidenceTable,
  improvementEvidenceLinksTable,
  improvementsTable,
  kloesTable,
  usersTable,
} from "@workspace/db";
import { close, listen, request as authenticatedRequest } from "../test/authenticated-request";

const managerId = `improvements-manager-${crypto.randomUUID()}`;
before(async () => {
  await db.insert(usersTable).values({ id: managerId, role: "admin" });
});
after(async () => {
  await db.delete(usersTable).where(eq(usersTable.id, managerId));
});
const request: typeof authenticatedRequest = (server, method, path, role, body, userId) =>
  authenticatedRequest(server, method, path, role, body, userId ?? (role === "admin" ? managerId : undefined));

const validInput = {
  identifiedDate: "2026-09-08",
  targetReviewDate: "2026-09-09",
  title: "Medication audit learning",
  source: "Audit",
  impact: "Reduced missed signatures on medication records.",
  evidenceIds: [] as number[],
  status: "Open",
  kloeId: null,
  staffLed: false,
};

test("admins can create, update, filter, fetch, and delete improvements", async () => {
  const server = await listen();
  let improvementId: number | undefined;
  try {
    const created = await request(server, "POST", "/improvements", "admin", validInput);
    assert.equal(created.status, 201);
    const improvement = created.body as {
      id: number;
      title: string;
      identifiedDate: string;
      targetReviewDate: string | null;
    };
    improvementId = improvement.id;
    assert.equal(improvement.title, validInput.title);
    assert.equal(improvement.identifiedDate, "2026-09-08");
    assert.equal(improvement.targetReviewDate, "2026-09-09");

    const updated = await request(
      server,
      "PATCH",
      `/improvements/${improvement.id}`,
      "admin",
      {
        status: "Monitoring",
        source: "Incident",
        impact: "Improved reporting.",
        identifiedDate: "2026-09-10",
        targetReviewDate: null,
      },
    );
    assert.equal(updated.status, 200);
    assert.equal((updated.body as { status: string }).status, "Monitoring");
    assert.equal((updated.body as { identifiedDate: string }).identifiedDate, "2026-09-10");
    assert.equal((updated.body as { targetReviewDate: string | null }).targetReviewDate, null);

    const filtered = await request(
      server,
      "GET",
      "/improvements?status=Monitoring&source=Incident",
      "admin",
    );
    assert.equal(filtered.status, 200);
    assert.equal(
      (filtered.body as Array<{ id: number }>).some((row) => row.id === improvement.id),
      true,
    );

    const fetched = await request(
      server,
      "GET",
      `/improvements/${improvement.id}`,
      "admin",
    );
    assert.equal(fetched.status, 200);

    assert.equal(
      (await request(server, "DELETE", `/improvements/${improvement.id}`, "admin"))
        .status,
      204,
    );
    improvementId = undefined;
  } finally {
    if (improvementId !== undefined) {
      await db.delete(improvementsTable).where(eq(improvementsTable.id, improvementId));
    }
    await close(server);
  }
});

test("evidence links reject duplicates and cascade independently of improvements", async () => {
  const server = await listen();
  const evidenceIds: number[] = [];
  let improvementId: number | undefined;
  try {
    const [kloe] = await db.select({ id: kloesTable.id }).from(kloesTable).limit(1);
    assert.ok(kloe, "Expected seeded KLOE data");
    const evidence = await db
      .insert(evidenceTable)
      .values([
        {
          kloeId: kloe.id,
          title: `Improvement link regression A ${Date.now()}`,
          evidenceType: "Test",
        },
        {
          kloeId: kloe.id,
          title: `Improvement link regression B ${Date.now()}`,
          evidenceType: "Test",
        },
      ])
      .returning({ id: evidenceTable.id });
    evidenceIds.push(...evidence.map((row) => row.id));

    const duplicate = await request(server, "POST", "/improvements", "admin", {
      ...validInput,
      evidenceIds: [evidence[0].id, evidence[0].id],
    });
    assert.equal(duplicate.status, 400);

    const created = await request(server, "POST", "/improvements", "admin", {
      ...validInput,
      evidenceIds: [evidence[0].id],
    });
    assert.equal(created.status, 201);
    improvementId = (created.body as { id: number }).id;

    const duplicateUpdate = await request(
      server,
      "PATCH",
      `/improvements/${improvementId}`,
      "admin",
      { evidenceIds: [evidence[1].id, evidence[1].id] },
    );
    assert.equal(duplicateUpdate.status, 400);

    const updated = await request(
      server,
      "PATCH",
      `/improvements/${improvementId}`,
      "admin",
      { evidenceIds: [evidence[1].id] },
    );
    assert.equal(updated.status, 200);
    assert.deepEqual((updated.body as { evidenceIds: number[] }).evidenceIds, [
      evidence[1].id,
    ]);

    await db.delete(evidenceTable).where(eq(evidenceTable.id, evidence[1].id));
    evidenceIds.splice(evidenceIds.indexOf(evidence[1].id), 1);
    assert.deepEqual(
      await db
        .select()
        .from(improvementEvidenceLinksTable)
        .where(eq(improvementEvidenceLinksTable.improvementId, improvementId)),
      [],
    );
    assert.equal(
      (
        await db
          .select()
          .from(improvementsTable)
          .where(eq(improvementsTable.id, improvementId))
      ).length,
      1,
    );
  } finally {
    for (const evidenceId of evidenceIds) {
      await db.delete(evidenceTable).where(eq(evidenceTable.id, evidenceId));
    }
    if (improvementId !== undefined) {
      await db.delete(improvementsTable).where(eq(improvementsTable.id, improvementId));
    }
    await close(server);
  }
});

test("validation rejects malformed dates, invalid sources, blank impact, and invalid IDs", async () => {
  const server = await listen();
  try {
    const invalidBodies = [
      { ...validInput, identifiedDate: "2026-02-30" },
      { ...validInput, targetReviewDate: "08/09/2026" },
      { ...validInput, source: "Spreadsheet" },
      { ...validInput, impact: "   " },
    ];
    for (const body of invalidBodies) {
      assert.equal(
        (await request(server, "POST", "/improvements", "admin", body)).status,
        400,
      );
    }
    for (const id of ["0", "-1", "1.5", "not-a-number"]) {
      for (const [method, body] of [
        ["GET", undefined],
        ["PATCH", { status: "Open" }],
        ["DELETE", undefined],
      ] as const) {
        assert.equal(
          (
            await request(
              server,
              method,
              `/improvements/${id}`,
              "admin",
              body,
            )
          ).status,
          400,
        );
      }
    }
  } finally {
    await close(server);
  }
});