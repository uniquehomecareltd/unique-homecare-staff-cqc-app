import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import test, { mock } from "node:test";
import { eq } from "drizzle-orm";
import {
  db, usersTable, clientsTable, clientAssignmentsTable, clientProfilesTable,
  clientProfileSharesTable, clientSourceDocumentsTable,
} from "@workspace/db";
import { objectStorageClient } from "../lib/objectStorage";
import { migrateClientProfileShares } from "../lib/clientProfileShareMigration";
import { close, listen, request } from "../test/authenticated-request";

test("profile sharing requires explicit unique manager link; assigned carers see reviewed content and only clean owned PDFs", async () => {
  await migrateClientProfileShares();
  const manager = randomUUID(), assigned = randomUUID(), outsider = randomUUID();
  const previousDir = process.env.PRIVATE_OBJECT_DIR;
  process.env.PRIVATE_OBJECT_DIR = "/test-private/shared-profile";
  const bucket = mock.method(objectStorageClient, "bucket", (() => ({
    file: () => ({ createReadStream: () => Readable.from([Buffer.from("%PDF-1.7\nclean")]) }),
  })) as unknown as typeof objectStorageClient.bucket);
  const server = await listen();
  let careId: number | undefined;
  let otherCareId: number | undefined;
  let profileId: string | undefined;
  let otherProfileId: string | undefined;
  try {
    await db.insert(usersTable).values([
      { id: manager, role: "admin" }, { id: assigned, role: "staff" }, { id: outsider, role: "staff" },
    ]);
    const [care, otherCare] = await db.insert(clientsTable).values([
      { reference: `TEST-${randomUUID()}`, name: "Test care client" },
      { reference: `TEST-${randomUUID()}`, name: "Other client" },
    ]).returning();
    careId = care.id; otherCareId = otherCare.id;
    const [profile, otherProfile] = await db.insert(clientProfilesTable).values([
      { name: "Test private profile", status: "draft", reviewNotes: "Never shown to staff", sections: {
        atAGlance: "Current care instructions", aboutMe: "", carePlan: "Care plan text",
        dailyRoutines: "", healthMedication: "", risksSafeguarding: "", contacts: "", documentsReviews: "",
      } },
      { name: "Other profile", status: "reviewed" },
    ]).returning();
    profileId = profile.id; otherProfileId = otherProfile.id;
    const sharePath = `/client-profiles/${profile.id}/share`;
    const readPath = `/clients/${care.id}/reviewed-profile`;
    const read = (role: "staff" | "admin", uid: string) => request(server, "GET", readPath, role, undefined, uid);
    const link = (id: number | null, version: number) => request(server, "PUT", sharePath, "admin", { careClientId: id, version }, manager);
    assert.equal((await request(server, "GET", sharePath, "staff", undefined, assigned)).status, 403);
    assert.equal((await request(server, "PUT", sharePath, "staff", { careClientId: care.id, version: 1 }, assigned)).status, 403);
    assert.equal((await request(server, "GET", readPath, "none")).status, 401);
    assert.equal((await read("staff", assigned)).status, 404, "not linked");
    await db.insert(clientAssignmentsTable).values({ clientId: care.id, staffId: assigned });
    await db.insert(clientAssignmentsTable).values({ clientId: otherCare.id, staffId: assigned });
    assert.equal((await read("staff", assigned)).status, 404, "assignment alone cannot share a profile");
    assert.equal((await link(care.id, 1)).status, 200);
    assert.equal((await link(otherCare.id, 1)).status, 409, "stale writes cannot relink");
    assert.equal((await read("staff", assigned)).status, 404, "draft is not shared");
    assert.equal((await read("staff", outsider)).status, 404);
    const otherLink = await request(server, "PUT", `/client-profiles/${otherProfile.id}/share`, "admin", { careClientId: care.id, version: 1 }, manager);
    assert.equal(otherLink.status, 409, "care client can link to only one profile");
    assert.equal((await read("staff", assigned)).status, 404, "failed link cannot displace existing one");
    const [pending, clean, different] = await db.insert(clientSourceDocumentsTable).values([
      { clientId: profile.id, fileName: "pending.pdf", fileSize: 22, contentType: "application/pdf", objectKey: randomUUID() },
      { clientId: profile.id, fileName: "clean.pdf", fileSize: 22, contentType: "application/pdf", objectKey: randomUUID(), scanStatus: "clean" },
      { clientId: otherProfile.id, fileName: "private.pdf", fileSize: 22, contentType: "application/pdf", objectKey: randomUUID(), scanStatus: "clean" },
    ]).returning();
    const download = (id: string, role: "staff" | "admin", uid: string) =>
      request(server, "GET", `${readPath}/source-documents/${id}/download`, role, undefined, uid);
    assert.equal((await download(clean.id, "staff", assigned)).status, 404, "draft cannot leak document bytes");
    await db.update(clientProfilesTable).set({ status: "reviewed" }).where(eq(clientProfilesTable.id, profile.id));
    const result = await read("staff", assigned);
    assert.equal(result.status, 200, JSON.stringify(result.body));
    assert.deepEqual(Object.keys(result.body as object).sort(), ["documents", "id", "name", "preferredName", "sections", "updatedAt", "version"]);
    assert.equal((result.body as { sections: { carePlan: string } }).sections.carePlan, "Care plan text");
    assert.deepEqual((result.body as { documents: { fileName: string }[] }).documents.map((d) => d.fileName), ["clean.pdf"]);
    assert.equal((await read("staff", outsider)).status, 404);
    assert.equal((await download(clean.id, "staff", outsider)).status, 404);
    assert.equal((await download(different.id, "staff", assigned)).status, 404, "other profile document ownership");
    assert.equal((await download(pending.id, "staff", assigned)).status, 423, "quarantine enforced on direct URL");
    assert.equal((await download(clean.id, "staff", assigned)).status, 200);
    assert.equal((await request(server, "PATCH", `/client-profiles/${profile.id}`, "staff", { version: 2, status: "draft" }, assigned)).status, 403);
    assert.equal((await request(server, "GET", `/client-profiles/${profile.id}/revisions`, "staff", undefined, assigned)).status, 403);
    assert.equal((await request(server, "GET", `/client-profiles/${profile.id}/source-documents`, "staff", undefined, assigned)).status, 403);
    await db.update(clientProfilesTable).set({ status: "archived" }).where(eq(clientProfilesTable.id, profile.id));
    assert.equal((await read("staff", assigned)).status, 404);
    assert.equal((await download(clean.id, "staff", assigned)).status, 404);
    await db.update(clientProfilesTable).set({ status: "reviewed" }).where(eq(clientProfilesTable.id, profile.id));
    assert.equal((await link(null, 2)).status, 200);
    assert.equal((await read("staff", assigned)).status, 404, "unlink revokes access");
    assert.equal((await link(care.id, 3)).status, 200);
    await db.delete(clientAssignmentsTable).where(eq(clientAssignmentsTable.staffId, assigned));
    assert.equal((await read("staff", assigned)).status, 404, "unassignment revokes access");
    assert.equal((await download(clean.id, "staff", assigned)).status, 404);
    assert.equal((await read("admin", manager)).status, 200);
  } finally {
    if (profileId) await db.delete(clientProfilesTable).where(eq(clientProfilesTable.id, profileId));
    if (otherProfileId) await db.delete(clientProfilesTable).where(eq(clientProfilesTable.id, otherProfileId));
    if (careId) await db.delete(clientsTable).where(eq(clientsTable.id, careId));
    if (otherCareId) await db.delete(clientsTable).where(eq(clientsTable.id, otherCareId));
    await db.delete(usersTable).where(eq(usersTable.id, assigned));
    await db.delete(usersTable).where(eq(usersTable.id, outsider));
    await db.delete(usersTable).where(eq(usersTable.id, manager));
    await close(server);
    bucket.mock.restore();
    if (previousDir === undefined) delete process.env.PRIVATE_OBJECT_DIR;
    else process.env.PRIVATE_OBJECT_DIR = previousDir;
  }
});