import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import http from "node:http";
import test, { after, before } from "node:test";
import { pool } from "@workspace/db";
import app from "../app";
import { createSession, SESSION_COOKIE } from "../lib/auth";
import { ensureImportGuardTables } from "../lib/replitImportGuard";
import { buildStoredZip } from "../lib/replitImportZip";

async function resetGuard() {
  await ensureImportGuardTables();
  await pool.query("UPDATE replit_import_state SET rows_locked = false, files_locked = false, rows_locked_at = null, files_locked_at = null WHERE id = 1");
  await pool.query("DELETE FROM replit_import_token_windows");
  await pool.query("DELETE FROM replit_import_log");
  await pool.query("DELETE FROM replit_import_ui_state");
  await pool.query("DELETE FROM replit_import_chunks");
  await pool.query("DELETE FROM replit_import_uploads");
}

before(resetGuard);
after(async () => {
  await resetGuard();
  await pool.query("DELETE FROM local_stored_objects WHERE object_key = 'local-bucket/private/uploads/import-page-doc'");
});

async function cookieFor(role: "admin" | "staff"): Promise<string> {
  const user = await pool.query<{ id: string; email: string; first_name: string; last_name: string }>(
    "SELECT id, email, first_name, last_name FROM users WHERE role = $1 AND archived_at IS NULL LIMIT 1",
    [role],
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
      role,
      isVisitMentor: false,
    },
  });
  return `${SESSION_COOKIE}=${sid}`;
}

function request(server: http.Server, method: string, path: string, headers: Record<string, string> = {}, body?: Buffer) {
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  return new Promise<{ status: number; body: string; location?: string }>((resolve, reject) => {
    const req = http.request({
      hostname: "127.0.0.1",
      port: address.port,
      path,
      method,
      headers: {
        ...headers,
        ...(body ? { "content-length": body.length } : {}),
      },
    }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => resolve({
        status: res.statusCode ?? 0,
        body: Buffer.concat(chunks).toString("utf8"),
        location: typeof res.headers.location === "string" ? res.headers.location : undefined,
      }));
    });
    req.on("error", reject);
    if (body) req.write(body);
    req.end();
  });
}

function multipart(fields: Record<string, string>, file?: { field: string; name: string; type: string; bytes: Buffer }) {
  const boundary = "----importpage";
  const chunks: Buffer[] = [];
  for (const [name, value] of Object.entries(fields)) {
    chunks.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`));
  }
  if (file) {
    chunks.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${file.field}"; filename="${file.name}"\r\nContent-Type: ${file.type}\r\n\r\n`));
    chunks.push(file.bytes);
    chunks.push(Buffer.from("\r\n"));
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`));
  return {
    body: Buffer.concat(chunks),
    type: `multipart/form-data; boundary=${boundary}`,
  };
}

test("import page is manager-only and works without page JavaScript", async () => {
  await resetGuard();
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  try {
    const anonymous = await request(server, "GET", "/admin/import-replit");
    assert.equal(anonymous.status, 401);
    const staff = await request(server, "GET", "/admin/import-replit", { cookie: await cookieFor("staff") });
    assert.equal(staff.status, 403);
    const managerCookie = await cookieFor("admin");
    const page = await request(server, "GET", "/admin/import-replit", { cookie: managerCookie });
    assert.equal(page.status, 200);
    assert.match(page.body, /Import token file/);
    assert.match(page.body, /Data file/);
    assert.match(page.body, /Documents ZIP/);
    assert.match(page.body, /Check \(dry run\)/);
    assert.match(page.body, /Import for real/);
    assert.match(page.body, /Finish documents/);
    assert.doesNotMatch(page.body, /<script/i);
    assert.match(page.body, /disabled/);
    const ui = await request(server, "GET", "/api/admin/import-ui", { cookie: managerCookie });
    assert.equal(ui.status, 200);
    assert.match(ui.body, /"tokenOk":false/);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});

test("manager can dry-run, import, upload a zip, and finish documents from the page", async () => {
  await resetGuard();
  const cookie = await cookieFor("admin");
  const sid = cookie.slice(`${SESSION_COOKIE}=`.length);
  await pool.query(
    "INSERT INTO replit_import_ui_state (sid, token_ok) VALUES ($1, true) ON CONFLICT (sid) DO UPDATE SET token_ok = true",
    [sid],
  );
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  try {
    const data = Buffer.from(JSON.stringify({ tables: { domains: [] }, dryRun: true }));
    const dry = multipart({ action: "dry-run" }, { field: "dataFile", name: "data.json", type: "application/json", bytes: data });
    const dryRes = await request(server, "POST", "/admin/import-replit/data", { cookie, "content-type": dry.type }, dry.body);
    assert.equal(dryRes.status, 303);
    const afterDry = await request(server, "GET", "/admin/import-replit", { cookie });
    assert.match(afterDry.body, /Dry run result/);
    assert.match(afterDry.body, /Import for real/);
    assert.doesNotMatch(afterDry.body, /name="action" value="import" disabled/);

    const real = multipart({ action: "import" }, { field: "dataFile", name: "data.json", type: "application/json", bytes: data });
    const realRes = await request(server, "POST", "/admin/import-replit/data", { cookie, "content-type": real.type }, real.body);
    assert.equal(realRes.status, 303);
    const locks = await pool.query<{ rows_locked: boolean }>("SELECT rows_locked FROM replit_import_state WHERE id = 1");
    assert.equal(locks.rows[0]?.rows_locked, true);

    const zip = buildStoredZip({
      "manifest.json": JSON.stringify([{ file: "doc.pdf", key: "/objects/uploads/import-page-doc", contentType: "application/pdf", size: 7 }]),
      "doc.pdf": Buffer.from("%PDF-pg"),
    });
    const zipForm = multipart({}, { field: "zipFile", name: "docs.zip", type: "application/zip", bytes: zip });
    const zipRes = await request(server, "POST", "/admin/import-replit/zip", { cookie, "content-type": zipForm.type }, zipForm.body);
    assert.equal(zipRes.status, 303);
    const afterZip = await request(server, "GET", "/admin/import-replit", { cookie });
    assert.match(afterZip.body, /ZIP result: 1 ok, 0 failed/);
    const stored = await pool.query("SELECT size_bytes FROM local_stored_objects WHERE object_key = $1", ["local-bucket/private/uploads/import-page-doc"]);
    assert.equal(stored.rows[0]?.size_bytes, 7);

    const done = await request(server, "POST", "/admin/import-replit/files-done", { cookie });
    assert.equal(done.status, 303);
    const fileLocks = await pool.query<{ files_locked: boolean }>("SELECT files_locked FROM replit_import_state WHERE id = 1");
    assert.equal(fileLocks.rows[0]?.files_locked, true);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});

test("chunked data upload assembles, verifies the hash, and dry-runs", async () => {
  await resetGuard();
  const cookie = await cookieFor("admin");
  const sid = cookie.slice(`${SESSION_COOKIE}=`.length);
  await pool.query(
    "INSERT INTO replit_import_ui_state (sid, token_ok) VALUES ($1, true) ON CONFLICT (sid) DO UPDATE SET token_ok = true",
    [sid],
  );
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  try {
    const data = Buffer.from(JSON.stringify({ tables: { domains: [] }, dryRun: true, pad: "x".repeat(100) }));
    const uploadId = randomUUID();
    const sha256 = createHash("sha256").update(data).digest("hex");
    const mid = Math.ceil(data.length / 2);
    const parts = [data.subarray(0, mid), data.subarray(mid)];
    for (const [index, part] of parts.entries()) {
      const form = multipart({
        uploadId,
        index: String(index),
        total: "2",
        kind: "data",
        action: "dry-run",
        size: String(data.length),
        sha256,
      }, { field: "chunk", name: "chunk", type: "application/octet-stream", bytes: part });
      const response = await request(server, "POST", "/api/admin/import-ui/chunk", { cookie, "content-type": form.type }, form.body);
      assert.equal(response.status, 200);
      if (index === 0) assert.match(response.body, /"complete":false/);
      else assert.match(response.body, /Dry run result/);
    }
    const leftover = await pool.query("SELECT count(*)::int AS count FROM replit_import_chunks WHERE upload_id = $1", [uploadId]);
    assert.equal(leftover.rows[0]?.count, 0);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});
