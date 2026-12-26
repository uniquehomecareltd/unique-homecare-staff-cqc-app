import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import test, { mock } from "node:test";
import express from "express";
import { eq, sql } from "drizzle-orm";
import {
  db, usersTable, personnelTable, personnelItemsTable as items, personnelDocumentsTable as documents,
  personnelSigningRequestsTable as requests, personnelSigningEventsTable as events,
} from "@workspace/db";
import signingRouter from "./personnel-signing";
import { personnelFileStore } from "../lib/personnelFiles";
import { PortalError } from "../lib/portalAccess";

test("private staff document signing pins clean PDF versions and records owner and manager signatures", async () => {
  await db.transaction(async (tx) => {
    const tableNames = ["users", "personnel", "personnel_items", "personnel_documents",
      "personnel_signing_requests", "personnel_signing_events"];
    for (const name of tableNames) await tx.execute(sql.raw(`CREATE TEMP TABLE "${name}" (LIKE public."${name}" INCLUDING ALL) ON COMMIT DROP`));
    await tx.execute(sql`SET LOCAL search_path TO pg_temp`);
    for (const name of ["personnel", "personnel_items", "personnel_documents", "personnel_signing_requests", "personnel_signing_events"]) {
      await tx.execute(sql.raw(`CREATE TEMP SEQUENCE "${name}_signing_seq" START 8000`));
      await tx.execute(sql.raw(`ALTER TABLE "${name}" ALTER COLUMN id SET DEFAULT nextval('${name}_signing_seq')`));
    }
    await tx.insert(usersTable).values([
      { id: "sign-manager", role: "admin", staffCode: "SG-M", firstName: "Synthetic", lastName: "Manager", forcePasswordChange: "false" },
      { id: "sign-owner", role: "staff", staffCode: "SG-S", firstName: "Synthetic", lastName: "Owner", forcePasswordChange: "false" },
      { id: "sign-other", role: "staff", staffCode: "SG-O", firstName: "Synthetic", lastName: "Other", forcePasswordChange: "false" },
    ]);
    const [person] = await tx.insert(personnelTable).values({ requestId: "synthetic-sign-person", userId: "sign-owner",
      name: "Synthetic Owner", email: "owner@signing.invalid", roleApplied: "Care staff", stage: "employee" }).returning();
    const [item] = await tx.insert(items).values({ requestId: "synthetic-sign-item", personId: person.id,
      title: "Synthetic staff policy", category: "policy", phase: "employment", status: "received" }).returning();
    const originalPdf = Buffer.from("%PDF-1.4\nSynthetic signing fixture — original bytes.\n%%EOF");
    const replacementPdf = Buffer.from("%PDF-1.4\nSynthetic replacement fixture with different bytes.\n%%EOF");
    const objects = new Map<string, { bytes: Buffer; generation: string }>();
    const put = (id: string, bytes: Buffer, generation: string) => objects.set(id, { bytes, generation });
    const doc = async (id: string, bytes: Buffer, generation: string, status = "clean", contentType = "application/pdf") => {
      put(id, bytes, generation);
      return tx.insert(documents).values({ id, itemId: item.id, fileName: `${id}.pdf`, contentType,
        size: bytes.length, status, generation }).returning();
    };
    const [firstDoc] = await doc("00000000-0000-4000-8000-000000000001", originalPdf, "generation-1");
    const [uncleanDoc] = await doc("00000000-0000-4000-8000-000000000002", originalPdf, "generation-quarantine", "rejected");
    const [pngDoc] = await doc("00000000-0000-4000-8000-000000000003", Buffer.from("not a pdf"), "generation-png", "clean", "image/png");

    const mocks = [
      mock.method(db, "transaction", async (work: (connection: typeof tx) => Promise<unknown>) => tx.transaction(work)),
      mock.method(personnelFileStore, "read", async (id: string, size: number, generation?: string) => {
        const object = objects.get(id);
        if (!object || object.bytes.length !== size || (generation && generation !== object.generation))
          throw new PortalError(423, "pinned generation not found");
        return { bytes: Buffer.from(object.bytes), generation: object.generation };
      }),
      mock.method(personnelFileStore, "unchanged", async (id: string, generation: string) => objects.get(id)?.generation === generation),
    ];
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      const id = req.get("x-test-user");
      req.user = id ? { id, role: id === "sign-manager" ? "admin" : "staff" } as Express.User : undefined;
      req.isAuthenticated = (() => !!req.user) as typeof req.isAuthenticated;
      next();
    });
    app.use(signingRouter);
    const server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => server.once("listening", resolve));
    const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    async function call(method: string, path: string, body?: unknown, user: string | null = "sign-manager", token?: string) {
      const response = await fetch(base + path, {
        method, headers: { ...(user ? { "x-test-user": user } : {}), ...(token ? { "X-Portal-Token": token } : {}),
          ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      const responseBody = response.headers.get("content-type")?.includes("application/pdf")
        ? Buffer.from(await response.arrayBuffer()) : await response.text();
      return { status: response.status, body: typeof responseBody === "string" && (responseBody.startsWith("{") || responseBody.startsWith("["))
        ? JSON.parse(responseBody) : responseBody, headers: response.headers };
    }
    const root = "/staff-portal/hr/signing-requests";
    const assign = (documentId: string, mode: "acknowledgement" | "agreement" = "acknowledgement", requireManagerCountersign = true) =>
      call("POST", root, { personId: person.id, documentId, mode, requireManagerCountersign });
    try {
      assert.equal((await call("GET", root, undefined, null)).status, 401);
      assert.equal((await call("GET", root, undefined, null, "f".repeat(64))).status, 401, "applicant tokens cannot reach staff signing");
      assert.deepEqual((await call("GET", root, undefined, "sign-owner")).body, [], "existing uploads are never assigned automatically");
      assert.equal((await assign(uncleanDoc.id)).status, 409);
      assert.equal((await assign(pngDoc.id)).status, 409, "only PDF content is assignable");

      const assigned = await assign(firstDoc.id);
      assert.equal(assigned.status, 201);
      assert.equal(assigned.body.status, "awaiting_staff");
      assert.equal(assigned.body.revision, 0);
      assert.equal(assigned.body.documentGeneration, "generation-1");
      assert.equal(assigned.body.documentSha256, createHash("sha256").update(originalPdf).digest("hex"));
      assert.match(assigned.body.consentText, /Acknowledgement/);
      const reqId = assigned.body.id as number;
      assert.equal((await assign(firstDoc.id)).status, 409, "one exact version cannot have overlapping active assignments");
      assert.equal((await call("GET", root, undefined, "sign-owner")).body.length, 1);
      assert.equal((await call("GET", `${root}?personId=${person.id}`, undefined, "sign-other")).status, 403);
      assert.equal((await call("GET", `${root}/${reqId}/source`, undefined, "sign-other")).status, 404);
      assert.equal((await call("GET", `${root}/${reqId}/source`, undefined, null)).status, 401);
      const preview = await call("GET", `${root}/${reqId}/source`, undefined, "sign-owner");
      assert.equal(preview.status, 200);
      assert.equal(Buffer.from(preview.body as Buffer).toString(), originalPdf.toString());
      assert.equal(preview.headers.get("cache-control"), "private, no-store");

      const sign = (body: unknown, user = "sign-owner") => call("POST", `${root}/${reqId}/sign`, body, user);
      assert.equal((await sign({ revision: 0, typedName: "Synthetic Owner", affirmConsent: false })).status, 400);
      assert.equal((await sign({ revision: 0, typedName: "Synthetic Owner", affirmConsent: true }, "sign-other")).status, 404);
      assert.equal((await sign({ revision: 1, typedName: "Synthetic Owner", affirmConsent: true })).status, 409);
      const signed = await sign({ revision: 0, typedName: "Synthetic Owner", affirmConsent: true });
      assert.equal(signed.status, 200);
      assert.equal(signed.body.status, "awaiting_manager");
      assert.equal(signed.body.revision, 1);
      assert.equal(signed.body.events.length, 1);
      assert.equal(signed.body.events[0].signerUserId, "sign-owner");
      assert.equal(signed.body.events[0].signerRole, "staff");
      assert.equal(signed.body.events[0].typedName, "Synthetic Owner");
      assert.ok(signed.body.events[0].signedAt.endsWith("Z"));
      assert.equal(signed.body.events[0].consentText, assigned.body.consentText);
      assert.equal((await sign({ revision: 1, typedName: "Synthetic Owner", affirmConsent: true })).status, 409, "staff signature is one-time");
      assert.equal((await call("GET", `${root}/${reqId}/receipt`, undefined, "sign-owner")).status, 409, "no receipt before countersign");
      assert.equal((await call("POST", `${root}/${reqId}/countersign`, { revision: 1, typedName: "Synthetic Manager", affirmConsent: true }, "sign-owner")).status, 403);

      const counter = await call("POST", `${root}/${reqId}/countersign`,
        { revision: 1, typedName: "Synthetic Manager", affirmConsent: true }, "sign-manager");
      assert.equal(counter.status, 200);
      assert.equal(counter.body.status, "completed");
      assert.equal(counter.body.events.length, 2);
      assert.equal(counter.body.events[1].signerUserId, "sign-manager");
      assert.equal(counter.body.events[1].signerRole, "authorised_manager");
      assert.notEqual(counter.body.events[0].signerUserId, counter.body.events[1].signerUserId);
      assert.equal((await call("POST", `${root}/${reqId}/countersign`,
        { revision: 2, typedName: "Synthetic Manager", affirmConsent: true }, "sign-manager")).status, 409);
      const receipt = await call("GET", `${root}/${reqId}/receipt`, undefined, "sign-owner");
      assert.equal(receipt.status, 200);
      assert.equal(receipt.headers.get("content-type"), "application/pdf");
      assert.ok((receipt.body as Buffer).toString().startsWith("%PDF-1.4"));
      assert.ok((receipt.body as Buffer).toString().includes(assigned.body.documentSha256));
      assert.ok((receipt.body as Buffer).toString().includes("employment check"));
      assert.equal((await call("GET", `${root}/${reqId}/receipt`, undefined, "sign-other")).status, 404);
      const managerReceipt = await call("GET", `${root}/${reqId}/receipt`, undefined, "sign-manager");
      assert.equal(managerReceipt.status, 200);
      assert.equal((await tx.select().from(events).where(eq(events.requestId, reqId))).length, 2);
      const [untouchedItem] = await tx.select().from(items).where(eq(items.id, item.id));
      assert.equal(untouchedItem.status, "received", "signing cannot mark HR verification complete");
      assert.equal(untouchedItem.verifiedAt, null);

      // A new upload is a new, explicitly assigned request with no inherited event.
      const [newDoc] = await doc("00000000-0000-4000-8000-000000000004", replacementPdf, "generation-2");
      const second = await assign(newDoc.id, "agreement", false);
      assert.equal(second.status, 201);
      assert.equal(second.body.status, "awaiting_staff");
      assert.notEqual(second.body.documentSha256, assigned.body.documentSha256);
      assert.deepEqual(second.body.events, []);
      assert.equal((await call("POST", `${root}/${second.body.id}/sign`,
        { revision: 1, typedName: "Synthetic Owner", affirmConsent: true }, "sign-owner")).status, 409);
      const secondSign = await call("POST", `${root}/${second.body.id}/sign`,
        { revision: 0, typedName: "Synthetic Owner", affirmConsent: true }, "sign-owner");
      assert.equal(secondSign.status, 200);
      assert.equal(secondSign.body.status, "completed", "staff-only signature completes when no countersignature was requested");
      assert.equal(secondSign.body.events.length, 1);
      assert.equal((await call("GET", `${root}/${second.body.id}/receipt`, undefined, "sign-owner")).status, 200);

      // Replacing bytes under an assigned object ID makes its pending request stale.
      const [thirdDoc] = await doc("00000000-0000-4000-8000-000000000005", originalPdf, "generation-3");
      const third = await assign(thirdDoc.id, "acknowledgement", false);
      assert.equal(third.status, 201);
      put(thirdDoc.id, replacementPdf, "generation-replaced");
      const stale = await call("POST", `${root}/${third.body.id}/sign`,
        { revision: 0, typedName: "Synthetic Owner", affirmConsent: true }, "sign-owner");
      assert.equal(stale.status, 423);
      assert.equal((await tx.select().from(events).where(eq(events.requestId, third.body.id))).length, 0);
      assert.equal((await call("GET", `${root}/${third.body.id}/source`, undefined, "sign-owner")).status, 423);
      // The completed record and receipt remain reproducible after a later upload.
      const oldReceipt = await call("GET", `${root}/${reqId}/receipt`, undefined, "sign-owner");
      assert.equal(oldReceipt.status, 200);
      assert.ok((oldReceipt.body as Buffer).toString().includes(assigned.body.documentSha256));

      const fourth = await assign(firstDoc.id, "acknowledgement", true);
      assert.equal(fourth.status, 201);
      const partialSign = await call("POST", `${root}/${fourth.body.id}/sign`,
        { revision: 0, typedName: "Synthetic Owner", affirmConsent: true }, "sign-owner");
      assert.equal(partialSign.status, 200);
      const withdraw = await call("POST", `${root}/${fourth.body.id}/withdraw`,
        { revision: 1, reason: "Synthetic cancelled acknowledgement" }, "sign-manager");
      assert.equal(withdraw.status, 200);
      assert.equal(withdraw.body.status, "withdrawn");
      assert.equal(withdraw.body.withdrawalReason, "Synthetic cancelled acknowledgement");
      assert.equal(withdraw.body.events.length, 1, "withdrawal preserves the already-recorded staff signature");
      assert.equal((await call("POST", `${root}/${fourth.body.id}/sign`,
        { revision: 2, typedName: "Synthetic Owner", affirmConsent: true }, "sign-owner")).status, 409);
      assert.equal((await call("POST", `${root}/${reqId}/withdraw`,
        { revision: 2, reason: "Too late" }, "sign-manager")).status, 409, "completed signing records cannot be withdrawn");
      assert.equal((await call("GET", root, undefined, "sign-owner")).body.some((r: any) => r.id === fourth.body.id), true);
      assert.deepEqual(objects.get(firstDoc.id)?.bytes, originalPdf, "signatures never modify the source PDF bytes");
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) => server.close((e) => e ? reject(e) : resolve()));
      for (const m of mocks) m.mock.restore();
    }
  }).catch((e) => { if (!e?.rollback) throw e; });
});
