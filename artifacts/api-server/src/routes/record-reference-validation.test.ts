import assert from "node:assert/strict";
import crypto from "node:crypto";
import test, { after, before } from "node:test";
import { eq } from "drizzle-orm";
import { db, usersTable } from "@workspace/db";
import { close, listen, request as authenticatedRequest } from "../test/authenticated-request";

const managerId = `reference-manager-${crypto.randomUUID()}`;
before(async () => {
  await db.insert(usersTable).values({ id: managerId, role: "admin" });
});
after(async () => {
  await db.delete(usersTable).where(eq(usersTable.id, managerId));
});
const request: typeof authenticatedRequest = (server, method, path, role, body, userId) =>
  authenticatedRequest(server, method, path, role, body, userId ?? (role === "admin" ? managerId : undefined));

const fractionalPathCases = [
  ["PATCH", "/actions/1.5"],
  ["DELETE", "/actions/1.5"],
  ["GET", "/audits/1.5"],
  ["PATCH", "/audits/1.5"],
  ["GET", "/documents/1.5"],
  ["DELETE", "/documents/1.5"],
  ["POST", "/documents/1.5/analyse"],
  ["GET", "/domains/1.5"],
  ["PATCH", "/evidence/1.5"],
  ["DELETE", "/evidence/1.5"],
  ["GET", "/family-surveys/1.5"],
  ["DELETE", "/family-surveys/1.5"],
  ["GET", "/kloes/1.5"],
  ["PATCH", "/kloes/1.5"],
  ["POST", "/kloes/1.5/suggest-rating"],
  ["POST", "/kloes/1.5/suggest-actions"],
  ["GET", "/questionnaires/1.5"],
  ["PATCH", "/questionnaires/1.5"],
  ["DELETE", "/questionnaires/1.5"],
  ["GET", "/questionnaires/1.5/evidence-files"],
  ["POST", "/questionnaires/1.5/evidence-files"],
  ["DELETE", "/questionnaires/1.5/evidence-files/1"],
  ["DELETE", "/questionnaires/1/evidence-files/1.5"],
  ["GET", "/questionnaires/1.5/evidence-files/1/download-url"],
  ["GET", "/questionnaires/1/evidence-files/1.5/download-url"],
  ["PUT", "/questionnaires/1.5/answers"],
  ["GET", "/staff-surveys/1.5"],
  ["PATCH", "/staff-surveys/1.5"],
  ["DELETE", "/staff-surveys/1.5"],
  ["PUT", "/staff-surveys/1.5/answers"],
] as const;

const queryFilterPaths = [
  "/kloes?domainId=",
  "/evidence?kloeId=",
  "/actions?kloeId=",
  "/kloe-questions?kloeId=",
  "/questionnaires?kloeId=",
  "/questionnaires/1/evidence-files?questionId=",
] as const;

test("path references reject zero, negatives, and fractions before route work begins", async () => {
  const server = await listen();

  try {
    for (const [method, path] of fractionalPathCases) {
      for (const invalidId of ["0", "-1", "1.5"]) {
        const invalidPath = path.replace("1.5", invalidId);
        const response = await request(server, method, invalidPath, "admin", {});
        assert.equal(
          response.status,
          400,
          `${method} ${invalidPath} should return 400`,
        );
      }
    }
  } finally {
    await close(server);
  }
});

test("record-reference query filters reject zero, negatives, and fractions", async () => {
  const server = await listen();

  try {
    for (const pathPrefix of queryFilterPaths) {
      for (const invalidId of ["0", "-1", "1.5"]) {
        const path = `${pathPrefix}${invalidId}`;
        const response = await request(server, "GET", path, "admin");
        assert.equal(response.status, 400, `GET ${path} should return 400`);
      }
    }
  } finally {
    await close(server);
  }
});

test("valid and omitted optional evidence filters still reach the route", async () => {
  const server = await listen();

  try {
    const omitted = await request(
      server,
      "GET",
      "/questionnaires/2147483647/evidence-files",
      "admin",
    );
    assert.equal(omitted.status, 200);
    assert.deepEqual(omitted.body, []);

    const valid = await request(
      server,
      "GET",
      "/questionnaires/2147483647/evidence-files?questionId=2147483647",
      "admin",
    );
    assert.equal(valid.status, 200);
    assert.deepEqual(valid.body, []);
  } finally {
    await close(server);
  }
});