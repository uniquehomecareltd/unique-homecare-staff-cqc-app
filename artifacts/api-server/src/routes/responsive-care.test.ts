import assert from "node:assert/strict";
import crypto from "node:crypto";
import test, { after, before } from "node:test";
import { eq } from "drizzle-orm";
import { db, responsiveCareTable, usersTable } from "@workspace/db";
import { close, listen, request as authenticatedRequest } from "../test/authenticated-request";

const managerId = `responsive-manager-${crypto.randomUUID()}`;
before(async () => {
  await db.insert(usersTable).values({ id: managerId, role: "admin" });
});
after(async () => {
  await db.delete(usersTable).where(eq(usersTable.id, managerId));
});
const request: typeof authenticatedRequest = (server, method, path, role, body, userId) =>
  authenticatedRequest(server, method, path, role, body, userId ?? (role === "admin" ? managerId : undefined));

const validInput = {
  clientName: "Test client",
  identifiedDate: "2026-09-08",
  requestIdentified: "The client requested a later morning visit.",
  raisedBy: "Client",
  triggerType: "Client request",
  actionTaken: "The rota was updated.",
  implementedDate: "2026-09-09",
  differenceMade: "The client can follow their preferred routine.",
  outcomeDirection: "Improved",
  impactAreas: ["Choice"],
  evidenceIds: [] as number[],
  status: "Monitoring",
  kloeId: null,
};

test("valid date-only values survive responsive care creation and updates", async () => {
  const server = await listen();
  let recordId: number | undefined;

  try {
    const created = await request(
      server,
      "POST",
      "/responsive-care",
      "admin",
      validInput,
    );
    assert.equal(created.status, 201);

    const createdRecord = created.body as {
      id: number;
      identifiedDate: string | null;
      implementedDate: string | null;
    };
    recordId = createdRecord.id;
    assert.equal(createdRecord.identifiedDate, "2026-09-08");
    assert.equal(createdRecord.implementedDate, "2026-09-09");

    const updated = await request(
      server,
      "PATCH",
      `/responsive-care/${recordId}`,
      "admin",
      {
        identifiedDate: "2026-09-10",
        implementedDate: null,
      },
    );
    assert.equal(updated.status, 200);
    assert.equal(
      (updated.body as { identifiedDate: string | null }).identifiedDate,
      "2026-09-10",
    );
    assert.equal(
      (updated.body as { implementedDate: string | null }).implementedDate,
      null,
    );

    assert.equal(
      (await request(server, "DELETE", `/responsive-care/${recordId}`, "admin"))
        .status,
      204,
    );
    recordId = undefined;
  } finally {
    if (recordId !== undefined) {
      await db
        .delete(responsiveCareTable)
        .where(eq(responsiveCareTable.id, recordId));
    }
    await close(server);
  }
});