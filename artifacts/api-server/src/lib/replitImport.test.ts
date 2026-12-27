import assert from "node:assert/strict";
import http from "node:http";
import test, { after, before } from "node:test";
import { pool } from "@workspace/db";
import app from "../app";
import { createSession, SESSION_COOKIE } from "./auth";
import { planFile } from "./carePlanFiles";
import { sourceFile } from "./clientSourceDocuments";
import { objectStorageClient, ObjectStorageService } from "./objectStorage";
import { buildStoredZip, readZipEntries } from "./replitImportZip";
import {
  importReplitTables,
  importRouteExpired,
  importStoredFile,
  resolveImportObjectKey,
} from "./replitImport";
import {
  ensureImportGuardTables,
  importLockState,
  lockFileImport,
  lockRowImport,
} from "./replitImportGuard";

const storage = new ObjectStorageService();

async function resetGuard() {
  await ensureImportGuardTables();
  await pool.query("UPDATE replit_import_state SET rows_locked = false, files_locked = false, rows_locked_at = null, files_locked_at = null WHERE id = 1");
  await pool.query("DELETE FROM replit_import_token_windows");
  await pool.query("DELETE FROM replit_import_log");
}

before(resetGuard);
after(async () => {
  await resetGuard();
  await pool.query("DELETE FROM local_stored_objects WHERE object_key LIKE 'local-bucket/private/uploads/import-test-%' OR object_key LIKE 'local-bucket/private/personnel/11111111-1111-4111-8111-111111111111'");
});

test("import route stays open through 2027-01-03T23:59:59Z and expires after that", () => {
  assert.equal(importRouteExpired(Date.parse("2027-01-03T23:59:59.000Z")), false);
  assert.equal(importRouteExpired(Date.parse("2027-01-03T23:59:59.001Z")), true);
});

test("document and personnel keys resolve to the local stored object keys the app reads", () => {
  assert.deepEqual(resolveImportObjectKey("/objects/uploads/policy.pdf"), {
    objectKey: "local-bucket/private/uploads/policy.pdf",
    kind: "document",
  });
  assert.deepEqual(resolveImportObjectKey("local-bucket/private/uploads/policy.pdf"), {
    objectKey: "local-bucket/private/uploads/policy.pdf",
    kind: "document",
  });
  assert.deepEqual(resolveImportObjectKey("personnel/11111111-1111-4111-8111-111111111111"), {
    objectKey: "local-bucket/private/personnel/11111111-1111-4111-8111-111111111111",
    kind: "personnel",
    documentId: "11111111-1111-4111-8111-111111111111",
  });
  assert.deepEqual(resolveImportObjectKey("safeguarding/11111111-1111-4111-8111-111111111111"), {
    objectKey: "local-bucket/private/safeguarding/11111111-1111-4111-8111-111111111111",
    kind: "safeguarding",
    documentId: "11111111-1111-4111-8111-111111111111",
  });
  assert.deepEqual(resolveImportObjectKey("local-bucket/private/care-plans/11111111-1111-4111-8111-111111111111"), {
    objectKey: "local-bucket/private/care-plans/11111111-1111-4111-8111-111111111111",
    kind: "care-plan",
    documentId: "11111111-1111-4111-8111-111111111111",
  });
  assert.deepEqual(resolveImportObjectKey("local-bucket/private/client-source-documents/11111111-1111-4111-8111-111111111111"), {
    objectKey: "local-bucket/private/client-source-documents/11111111-1111-4111-8111-111111111111",
    kind: "client-source",
    documentId: "11111111-1111-4111-8111-111111111111",
  });
});

test("imported document bytes are readable through the documents object_path lookup", async () => {
  const bytes = Buffer.from("%PDF-import-test");
  const stored = await importStoredFile({
    key: "/objects/uploads/import-test-doc",
    bytes,
    contentType: "application/pdf",
  });
  assert.equal(stored.objectKey, "local-bucket/private/uploads/import-test-doc");
  const file = await storage.getObjectEntityFile("/objects/uploads/import-test-doc");
  const [downloaded] = await file.download();
  assert.equal(downloaded.toString(), bytes.toString());
});

test("care-plan and client-source keys resolve the way the app reads those rows", async () => {
  const planId = "22222222-2222-4222-8222-222222222222";
  const sourceId = "33333333-3333-4333-8333-333333333333";
  await importStoredFile({
    key: `local-bucket/private/care-plans/${planId}`,
    bytes: Buffer.from("%PDF-plan"),
    contentType: "application/pdf",
  });
  await importStoredFile({
    key: `local-bucket/private/client-source-documents/${sourceId}`,
    bytes: Buffer.from("%PDF-source"),
    contentType: "application/pdf",
  });
  const [planBytes] = await planFile(planId).download();
  const [sourceBytes] = await sourceFile(sourceId).download();
  assert.equal(planBytes.toString(), "%PDF-plan");
  assert.equal(sourceBytes.toString(), "%PDF-source");
});

test("stored zip entries round-trip through the reader", () => {
  const zip = buildStoredZip({
    "manifest.json": JSON.stringify([{ file: "docs/a.pdf", key: "/objects/uploads/a", contentType: "application/pdf", size: 4 }]),
    "docs/a.pdf": Buffer.from("%PDF"),
  });
  const entries = readZipEntries(zip);
  assert.equal(entries.get("docs/a.pdf")?.toString(), "%PDF");
  assert.match(entries.get("manifest.json")?.toString() ?? "", /objects\/uploads\/a/);
});

test("imported personnel bytes keep the row generation", async () => {
  const id = "11111111-1111-4111-8111-111111111111";
  const person = await pool.query<{ id: number }>(
    `INSERT INTO personnel (request_id, name, email, role_applied)
     VALUES ('import-test-person', 'Import Test', 'import-test@example.test', 'Carer')
     RETURNING id`,
  );
  const item = await pool.query<{ id: number }>(
    `INSERT INTO personnel_items (request_id, person_id, title, category)
     VALUES ('import-test-item', $1, 'ID', 'identity')
     RETURNING id`,
    [person.rows[0]?.id],
  );
  await pool.query(
    `INSERT INTO personnel_documents (id, item_id, file_name, content_type, size, generation, status)
     VALUES ($1, $2, 'id.pdf', 'application/pdf', 8, 'replit-gen-1', 'unscanned')
     ON CONFLICT (id) DO UPDATE SET generation = 'replit-gen-1', size = 8, item_id = EXCLUDED.item_id`,
    [id, item.rows[0]?.id],
  );
  const stored = await importStoredFile({
    key: id,
    bytes: Buffer.from("%PDF-hr"),
    contentType: "application/pdf",
  });
  assert.equal(stored.generation, "replit-gen-1");
  const file = objectStorageClient.bucket("local-bucket").file(`private/personnel/${id}`);
  const [meta] = await file.getMetadata();
  assert.equal(meta.generation, "replit-gen-1");
  await pool.query("DELETE FROM personnel_documents WHERE id = $1", [id]);
  await pool.query("DELETE FROM personnel_items WHERE request_id = 'import-test-item'");
  await pool.query("DELETE FROM personnel WHERE request_id = 'import-test-person'");
});

test("row and file locks are independent", async () => {
  await resetGuard();
  await lockRowImport();
  assert.deepEqual(await importLockState(), { rowsLocked: true, filesLocked: false });
  await lockFileImport();
  assert.deepEqual(await importLockState(), { rowsLocked: true, filesLocked: true });
});

async function managerCookie(): Promise<string> {
  const user = await pool.query<{ id: string; email: string; first_name: string; last_name: string; role: string }>(
    "SELECT id, email, first_name, last_name, role FROM users WHERE role = 'admin' AND archived_at IS NULL LIMIT 1",
  );
  const row = user.rows[0];
  assert.ok(row);
  const sid = await createSession({
    user: {
      id: row.id,
      email: row.email,
      firstName: row.first_name,
      lastName: row.last_name,
      profileImageUrl: null,
      role: "admin",
      isVisitMentor: false,
    },
  });
  return `${SESSION_COOKIE}=${sid}`;
}

async function staffCookie(): Promise<string> {
  const user = await pool.query<{ id: string; email: string; first_name: string; last_name: string }>(
    "SELECT id, email, first_name, last_name FROM users WHERE role = 'staff' AND archived_at IS NULL LIMIT 1",
  );
  const row = user.rows[0];
  assert.ok(row);
  const sid = await createSession({
    user: {
      id: row.id,
      email: row.email,
      firstName: row.first_name,
      lastName: row.last_name,
      profileImageUrl: null,
      role: "staff",
      isVisitMentor: false,
    },
  });
  return `${SESSION_COOKIE}=${sid}`;
}

function request(server: http.Server, method: string, path: string, headers: Record<string, string> = {}, body?: Buffer | string) {
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  return new Promise<{ status: number; body: string }>((resolve, reject) => {
    const req = http.request({
      hostname: "127.0.0.1",
      port: address.port,
      path,
      method,
      headers: {
        ...headers,
        ...(body ? { "content-length": Buffer.byteLength(body) } : {}),
      },
    }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString("utf8") }));
    });
    req.on("error", reject);
    if (body) req.write(body);
    req.end();
  });
}

test("import routes reject callers who are not a signed-in manager", async () => {
  await resetGuard();
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  try {
    const anonymous = await request(server, "GET", "/api/admin/import-replit/status", { "x-import-token": "wrong-token" });
    assert.equal(anonymous.status, 401);
    const staff = await request(server, "GET", "/api/admin/import-replit/status", {
      cookie: await staffCookie(),
      "x-import-token": "wrong-token",
    });
    assert.equal(staff.status, 403);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});

test("failed import tokens return 401, then 429 after five failures, and calls are logged", async () => {
  await resetGuard();
  const cookie = await managerCookie();
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  try {
    for (let i = 0; i < 5; i += 1) {
      const response = await request(server, "GET", "/api/admin/import-replit/status", {
        cookie,
        "x-import-token": "wrong-token",
      });
      assert.equal(response.status, 401);
    }
    const limited = await request(server, "GET", "/api/admin/import-replit/status", {
      cookie,
      "x-import-token": "wrong-token",
    });
    assert.equal(limited.status, 429);
    const logs = await pool.query<{ mode: string; status: number }>(
      "SELECT mode, status FROM replit_import_log WHERE mode = 'status' AND status IN (401, 429) ORDER BY id DESC LIMIT 6",
    );
    assert.equal(logs.rows.length, 6);
    assert.equal(logs.rows[0]?.status, 429);
    assert.equal(logs.rows[5]?.mode, "status");
  } finally {
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});

test("file route requires a manager session and accepts a raw body", async () => {
  await resetGuard();
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  try {
    const missing = await request(server, "POST", "/api/admin/import-replit/file?key=/objects/uploads/import-test-raw", {
      "content-type": "application/pdf",
    }, Buffer.from("%PDF-raw"));
    assert.equal(missing.status, 401);
    const managerMissingToken = await request(server, "POST", "/api/admin/import-replit/file?key=/objects/uploads/import-test-raw", {
      cookie: await managerCookie(),
      "content-type": "application/pdf",
    }, Buffer.from("%PDF-raw"));
    assert.equal(managerMissingToken.status, 401);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});

test("dry run inserts action proposal arrays inside a rolled-back transaction", async () => {
  await pool.query("DELETE FROM action_proposals WHERE source_key = 'import-array-test'");
  const row = {
    id: 900001,
    source_key: "import-array-test",
    source_hash: "h",
    source_label: "l",
    source_href: "/x",
    source_refs: ["a", "b"],
    kloe_id: 1,
    title: "t",
    description: "d",
    status: "proposed",
  };
  const dry = await importReplitTables({ dryRun: true, tables: { action_proposals: [row] } });
  assert.equal(dry.tables.action_proposals?.errors.length, 0);
  const afterDry = await pool.query("SELECT count(*)::int AS count FROM action_proposals WHERE source_key = 'import-array-test'");
  assert.equal(afterDry.rows[0]?.count, 0);
  const real = await importReplitTables({ dryRun: false, tables: { action_proposals: [row] } });
  assert.equal(real.tables.action_proposals?.insertedOrUpdated, 1);
  const stored = await pool.query<{ source_refs: string[] }>("SELECT source_refs FROM action_proposals WHERE source_key = 'import-array-test'");
  assert.deepEqual(stored.rows[0]?.source_refs, ["a", "b"]);
  await pool.query("DELETE FROM action_proposals WHERE source_key = 'import-array-test'");
});
