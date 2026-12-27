import { createHash } from "node:crypto";
import type { Express, NextFunction, Request, Response } from "express";
import multer from "multer";
import { db, pool, usersTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import { getSessionId } from "../lib/auth";
import { importReplitTables, importStatus, importStoredFile, importRouteExpired } from "../lib/replitImport";
import {
  authorizeImportRequest,
  ensureImportGuardTables,
  importLockState,
  lockFileImport,
  lockRowImport,
  logImportCall,
  type ImportMode,
} from "../lib/replitImportGuard";
import { readZipEntries } from "../lib/replitImportZip";

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 32 * 1024 * 1024, files: 2 },
});
const chunkUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 3 * 1024 * 1024, files: 1 },
});
const CHUNK_BYTES = 3 * 1024 * 1024;
const UPLOAD_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type UiState = {
  tokenOk: boolean;
  dryRunSha256: string | null;
  lastResult: string | null;
};

function requestIp(req: Request): string {
  return req.ip ?? "unknown";
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function wantsJson(req: Request): boolean {
  return req.originalUrl.startsWith("/api/") || req.path.startsWith("/api/");
}

function sendFailure(req: Request, res: Response, status: number, error: string): void {
  if (wantsJson(req)) {
    res.status(status).json({ error });
    return;
  }
  res.status(status).type("html").send(pageShell(error, `<p>${escapeHtml(error)}</p>`));
}

async function requireManager(req: Request, res: Response, mode: ImportMode): Promise<boolean> {
  if (importRouteExpired()) {
    await logImportCall({ mode, counts: {}, status: 410, ip: requestIp(req) });
    sendFailure(req, res, 410, "This import page expired after 2027-01-03T23:59:59Z.");
    return false;
  }
  if (!req.isAuthenticated()) {
    await logImportCall({ mode, counts: {}, status: 401, ip: requestIp(req) });
    sendFailure(req, res, 401, "Sign in as the manager, then open this page again.");
    return false;
  }
  const [user] = await db.select({ role: usersTable.role, archivedAt: usersTable.archivedAt }).from(usersTable)
    .where(eq(usersTable.id, req.user.id));
  if (user?.role !== "admin" || user.archivedAt) {
    await logImportCall({ mode, counts: {}, status: 403, ip: requestIp(req) });
    sendFailure(req, res, 403, "This page is only for the signed-in manager.");
    return false;
  }
  return true;
}

async function loadUiState(sid: string): Promise<UiState> {
  await ensureImportGuardTables();
  const result = await pool.query<{ token_ok: boolean; dry_run_sha256: string | null; last_result: string | null }>(
    "SELECT token_ok, dry_run_sha256, last_result FROM replit_import_ui_state WHERE sid = $1",
    [sid],
  );
  return {
    tokenOk: Boolean(result.rows[0]?.token_ok),
    dryRunSha256: result.rows[0]?.dry_run_sha256 ?? null,
    lastResult: result.rows[0]?.last_result ?? null,
  };
}

async function saveUiState(sid: string, patch: Partial<UiState>): Promise<void> {
  await ensureImportGuardTables();
  const current = await loadUiState(sid);
  await pool.query(
    `INSERT INTO replit_import_ui_state (sid, token_ok, dry_run_sha256, last_result, updated_at)
     VALUES ($1, $2, $3, $4, now())
     ON CONFLICT (sid) DO UPDATE SET
       token_ok = EXCLUDED.token_ok,
       dry_run_sha256 = EXCLUDED.dry_run_sha256,
       last_result = EXCLUDED.last_result,
       updated_at = now()`,
    [
      sid,
      patch.tokenOk ?? current.tokenOk,
      patch.dryRunSha256 === undefined ? current.dryRunSha256 : patch.dryRunSha256,
      patch.lastResult === undefined ? current.lastResult : patch.lastResult,
    ],
  );
}

function pageShell(title: string, body: string): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(title)}</title>
  <style>
    body { font-family: sans-serif; max-width: 880px; margin: 24px auto; padding: 0 16px; color: #122; }
    h1, h2 { margin-bottom: 8px; }
    form, section { border: 1px solid #ccd; border-radius: 8px; padding: 16px; margin: 16px 0; }
    label { display: block; font-weight: 600; margin-bottom: 6px; }
    button { margin: 8px 8px 0 0; padding: 8px 12px; }
    pre { white-space: pre-wrap; background: #f6f7f9; padding: 12px; border-radius: 6px; }
    .muted { color: #456; }
  </style>
</head>
<body>
  <h1>${escapeHtml(title)}</h1>
  ${body}
</body>
</html>`;
}

function formatImportResult(result: Awaited<ReturnType<typeof importReplitTables>>): string {
  const lines = [
    result.dryRun ? "Dry run result" : "Real import result",
    `Unknown tables: ${result.unknownTables.join(", ") || "none"}`,
  ];
  for (const [name, table] of Object.entries(result.tables)) {
    const skipped = table.errors.filter((error) => error.startsWith("Skipped") || error === "Unknown table.").length;
    lines.push(
      `${name}: received ${table.rowsReceived}, insert ${table.wouldInsert}, update ${table.wouldUpdate}, written ${table.insertedOrUpdated}, skipped ${skipped}, errors ${table.errors.length}`,
    );
    for (const error of table.errors) lines.push(`  - ${error}`);
    if (table.unknownColumnsDropped.length) lines.push(`  dropped columns: ${table.unknownColumnsDropped.join(", ")}`);
  }
  return lines.join("\n");
}

function dryRunClean(result: Awaited<ReturnType<typeof importReplitTables>>): boolean {
  return Object.values(result.tables).every((table) =>
    table.errors.every((error) => error.startsWith("Skipped") || error === "Unknown table."),
  );
}

async function renderPage(req: Request, res: Response, message?: string): Promise<void> {
  const sid = getSessionId(req);
  if (!sid) {
    res.status(401).type("html").send(pageShell("Sign in required", "<p>Sign in as the manager, then open this page again.</p>"));
    return;
  }
  const [state, locks] = await Promise.all([loadUiState(sid), importLockState()]);
  let statusBlock = "<p class=\"muted\">Upload the import token file to load current status counts.</p>";
  if (state.tokenOk) {
    const status = await importStatus();
    const rows = Object.entries(status.counts).map(([name, count]) => `${name}: ${count}`).join("\n");
    statusBlock = `<pre>${escapeHtml(`Rows locked: ${locks.rowsLocked}\nFiles locked: ${locks.filesLocked}\n${rows}`)}</pre>`;
    await logImportCall({
      mode: "status",
      counts: {
        tables: Object.keys(status.counts).length,
        rows: Object.values(status.counts).reduce((sum, count) => sum + count, 0),
        rowsLocked: locks.rowsLocked,
        filesLocked: locks.filesLocked,
      },
      status: 200,
      ip: requestIp(req),
    });
  }

  const importDisabled = !state.tokenOk || !state.dryRunSha256 || locks.rowsLocked;
  const zipDisabled = !state.tokenOk || locks.filesLocked;
  const body = `
    ${message ? `<p>${escapeHtml(message)}</p>` : ""}
    <section>
      <h2>Status</h2>
      ${statusBlock}
    </section>
    <form method="post" action="/admin/import-replit/token" enctype="multipart/form-data">
      <label for="tokenFile">Import token file</label>
      <input id="tokenFile" name="tokenFile" type="file" accept=".txt,text/plain" required>
      <button type="submit">Check token</button>
      <p class="muted">${state.tokenOk ? "Token accepted for this sign-in session." : "The token is read on the server and never shown."}</p>
    </form>
    <form method="post" action="/admin/import-replit/data" enctype="multipart/form-data">
      <label for="dataFile">Data file</label>
      <input id="dataFile" name="dataFile" type="file" accept=".json,application/json" required>
      <button type="submit" name="action" value="dry-run" ${state.tokenOk && !locks.rowsLocked ? "" : "disabled"}>Check (dry run)</button>
      <button type="submit" name="action" value="import" ${importDisabled ? "disabled" : ""}>Import for real</button>
      <p class="muted">Import for real stays disabled until a clean dry run of the same file succeeds in this session. Choose the same JSON file again before clicking it.</p>
    </form>
    <form method="post" action="/admin/import-replit/zip" enctype="multipart/form-data">
      <label for="zipFile">Documents ZIP</label>
      <input id="zipFile" name="zipFile" type="file" accept=".zip,application/zip" required>
      <button type="submit" ${zipDisabled ? "disabled" : ""}>Upload ZIP</button>
      <p class="muted">Upload one ZIP at a time. Each ZIP must contain manifest.json.</p>
    </form>
    <form method="post" action="/admin/import-replit/files-done">
      <button type="submit" ${zipDisabled ? "disabled" : ""}>Finish documents</button>
    </form>
    <section>
      <h2>Last result</h2>
      <pre>${escapeHtml(state.lastResult ?? "No import action yet.")}</pre>
    </section>
  `;
  res.status(200).type("html").send(pageShell("Replit data import", body));
}

async function requireUiToken(req: Request, res: Response, mode: ImportMode): Promise<boolean> {
  const sid = getSessionId(req);
  if (!sid) return false;
  const state = await loadUiState(sid);
  if (state.tokenOk) {
    if (importRouteExpired()) {
      await logImportCall({ mode, counts: {}, status: 410, ip: requestIp(req) });
      sendFailure(req, res, 410, "This import page expired after 2027-01-03T23:59:59Z.");
      return false;
    }
    return true;
  }
  await logImportCall({ mode, counts: {}, status: 401, ip: requestIp(req) });
  sendFailure(req, res, 401, "Upload the import token file first.");
  return false;
}

async function uiSnapshot(req: Request) {
  const sid = getSessionId(req)!;
  const [state, locks] = await Promise.all([loadUiState(sid), importLockState()]);
  const status = state.tokenOk ? await importStatus() : null;
  if (status) {
    await logImportCall({
      mode: "status",
      counts: {
        tables: Object.keys(status.counts).length,
        rows: Object.values(status.counts).reduce((sum, count) => sum + count, 0),
        rowsLocked: locks.rowsLocked,
        filesLocked: locks.filesLocked,
      },
      status: 200,
      ip: requestIp(req),
    });
  }
  return {
    tokenOk: state.tokenOk,
    dryRunReady: Boolean(state.dryRunSha256),
    rowsLocked: locks.rowsLocked,
    filesLocked: locks.filesLocked,
    counts: status?.counts ?? {},
    lastResult: state.lastResult,
    expiresAt: "2027-01-03T23:59:59.000Z",
  };
}

function finishUi(req: Request, res: Response, status = 200): void {
  if (wantsJson(req)) {
    void uiSnapshot(req).then((body) => res.status(status).json(body)).catch((error: unknown) => {
      res.status(500).json({ error: error instanceof Error ? error.message : "Import status failed." });
    });
    return;
  }
  res.redirect(303, "/admin/import-replit");
}

function uploadedFile(req: Request, field: string): Express.Multer.File | undefined {
  const files = req.files as Record<string, Express.Multer.File[]> | undefined;
  return files?.[field]?.[0] ?? (req.file?.fieldname === field ? req.file : undefined);
}

async function withLongQuery<T>(work: (query: typeof pool.query) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("SET statement_timeout = 60000");
    const query = client.query.bind(client) as typeof pool.query;
    return await work(query);
  } finally {
    client.release();
  }
}

async function processDataFile(sid: string, bytes: Buffer, dryRun: boolean, ip: string): Promise<number> {
  const mode: ImportMode = dryRun ? "dry-run" : "import";
  if (bytes.length > 32 * 1024 * 1024) {
    await saveUiState(sid, { lastResult: "Data file is larger than 32 MB." });
    return 400;
  }
  const hash = createHash("sha256").update(bytes).digest("hex");
  const state = await loadUiState(sid);
  if (!dryRun) {
    const locks = await importLockState();
    if (locks.rowsLocked) {
      await logImportCall({ mode, counts: {}, status: 410, ip });
      await saveUiState(sid, { lastResult: "Row import is locked." });
      return 410;
    }
    if (!state.dryRunSha256 || state.dryRunSha256 !== hash) {
      await saveUiState(sid, { lastResult: "Import for real needs a clean dry run of this same file first." });
      return 400;
    }
  }
  try {
    const payload = JSON.parse(bytes.toString("utf8")) as { tables?: Record<string, Record<string, unknown>[]> };
    const result = await importReplitTables({ tables: payload.tables, dryRun });
    const failed = !dryRunClean(result);
    const status = failed && !dryRun ? 400 : 200;
    if (dryRun) {
      await saveUiState(sid, {
        dryRunSha256: failed ? null : hash,
        lastResult: formatImportResult(result),
      });
    } else if (status === 200) {
      await lockRowImport();
      await saveUiState(sid, { lastResult: formatImportResult(result) });
    } else {
      await saveUiState(sid, { lastResult: formatImportResult(result) });
    }
    await logImportCall({
      mode,
      counts: { dryRun, fileSha256: hash, tables: Object.keys(result.tables).length },
      status,
      ip,
    });
    return status;
  } catch (error) {
    await logImportCall({ mode, counts: {}, status: 400, ip });
    await saveUiState(sid, { dryRunSha256: dryRun ? null : state.dryRunSha256, lastResult: error instanceof Error ? error.message : "Import failed." });
    return 400;
  }
}

async function processZipFile(sid: string, bytes: Buffer, ip: string): Promise<number> {
  const locks = await importLockState();
  if (locks.filesLocked) {
    await logImportCall({ mode: "zip", counts: {}, status: 410, ip });
    await saveUiState(sid, { lastResult: "File import is locked." });
    return 410;
  }
  if (bytes.length > 30 * 1024 * 1024) {
    await saveUiState(sid, { lastResult: "ZIP file is larger than 30 MB." });
    return 400;
  }
  const failed: string[] = [];
  let ok = 0;
  try {
    const entries = readZipEntries(bytes);
    const manifestBytes = entries.get("manifest.json");
    if (!manifestBytes) throw new Error("ZIP is missing manifest.json.");
    const manifest = JSON.parse(manifestBytes.toString("utf8")) as Array<{ file?: string; key?: string; contentType?: string; size?: number }>;
    if (!Array.isArray(manifest)) throw new Error("manifest.json must be an array.");
    for (const item of manifest) {
      const key = typeof item.key === "string" ? item.key : "";
      try {
        const path = typeof item.file === "string" ? item.file.replaceAll("\\", "/").replace(/^\/+/, "") : "";
        const fileBytes = path ? entries.get(path) : undefined;
        if (!fileBytes) throw new Error("File missing from ZIP.");
        if (typeof item.size === "number" && item.size !== fileBytes.length) throw new Error("Size does not match manifest.");
        await importStoredFile({
          key,
          bytes: fileBytes,
          contentType: typeof item.contentType === "string" && item.contentType ? item.contentType : "application/octet-stream",
        });
        ok += 1;
      } catch (error) {
        failed.push(`${key || item.file || "unknown"}: ${error instanceof Error ? error.message : "failed"}`);
      }
    }
    const summary = `ZIP result: ${ok} ok, ${failed.length} failed${failed.length ? `\n${failed.join("\n")}` : ""}`;
    await saveUiState(sid, { lastResult: summary });
    const status = failed.length ? 400 : 200;
    await logImportCall({ mode: "zip", counts: { ok, failed: failed.length, failedKeys: failed }, status, ip });
    return status;
  } catch (error) {
    await logImportCall({ mode: "zip", counts: {}, status: 400, ip });
    await saveUiState(sid, { lastResult: error instanceof Error ? error.message : "ZIP import failed." });
    return 400;
  }
}

async function clearUpload(uploadId: string): Promise<void> {
  await pool.query("DELETE FROM replit_import_chunks WHERE upload_id = $1", [uploadId]);
}

export function registerImportPage(app: Express): void {
  app.get(["/admin/import-replit", "/admin/import-replit/"], async (req, res) => {
    if (!await requireManager(req, res, "page")) return;
    await renderPage(req, res);
  });

  app.get("/api/admin/import-ui", async (req, res) => {
    if (!await requireManager(req, res, "page")) return;
    res.setHeader("Cache-Control", "no-store");
    res.json(await uiSnapshot(req));
  });

  app.post(["/admin/import-replit/token", "/api/admin/import-ui/token"], upload.fields([{ name: "tokenFile", maxCount: 1 }]), async (req, res) => {
    if (!await requireManager(req, res, "page")) return;
    const sid = getSessionId(req);
    const file = uploadedFile(req, "tokenFile");
    const token = file ? file.buffer.toString("utf8").trim() : "";
    const auth = await authorizeImportRequest({ ip: requestIp(req), token, mode: "page" });
    if (!sid || !auth.ok) {
      if (sid) await saveUiState(sid, { tokenOk: false, lastResult: auth.ok ? "Token rejected." : auth.error });
      sendFailure(req, res, auth.ok ? 401 : auth.status, auth.ok ? "Token rejected." : auth.error);
      return;
    }
    await saveUiState(sid, { tokenOk: true, lastResult: "Token accepted." });
    finishUi(req, res);
  });

  app.post(["/admin/import-replit/data", "/api/admin/import-ui/data"], upload.fields([{ name: "dataFile", maxCount: 1 }]), async (req, res) => {
    const dryRun = req.body?.action !== "import";
    const mode: ImportMode = dryRun ? "dry-run" : "import";
    if (!await requireManager(req, res, mode)) return;
    if (!await requireUiToken(req, res, mode)) return;
    const sid = getSessionId(req)!;
    const file = uploadedFile(req, "dataFile");
    if (!file) {
      await saveUiState(sid, { lastResult: "Choose a JSON data file." });
      finishUi(req, res);
      return;
    }
    await processDataFile(sid, file.buffer, dryRun, requestIp(req));
    finishUi(req, res);
  });

  app.post(["/admin/import-replit/zip", "/api/admin/import-ui/zip"], upload.fields([{ name: "zipFile", maxCount: 1 }]), async (req, res) => {
    if (!await requireManager(req, res, "zip")) return;
    if (!await requireUiToken(req, res, "zip")) return;
    const sid = getSessionId(req)!;
    const file = uploadedFile(req, "zipFile");
    if (!file) {
      await saveUiState(sid, { lastResult: "Choose a ZIP file." });
      finishUi(req, res);
      return;
    }
    const status = await processZipFile(sid, file.buffer, requestIp(req));
    finishUi(req, res);
  });

  app.post("/api/admin/import-ui/chunk", chunkUpload.single("chunk"), async (req, res) => {
    const kind = req.body?.kind === "zip" ? "zip" : "data";
    const dryRun = req.body?.action !== "import";
    const mode: ImportMode = kind === "zip" ? "zip" : dryRun ? "dry-run" : "import";
    if (!await requireManager(req, res, mode)) return;
    if (!await requireUiToken(req, res, mode)) return;
    const sid = getSessionId(req)!;
    const uploadId = typeof req.body?.uploadId === "string" ? req.body.uploadId : "";
    const index = Number(req.body?.index);
    const total = Number(req.body?.total);
    const expectedSize = Number(req.body?.size);
    const expectedSha256 = typeof req.body?.sha256 === "string" ? req.body.sha256.toLowerCase() : "";
    const chunk = req.file;
    if (!UPLOAD_ID.test(uploadId) || !Number.isInteger(index) || !Number.isInteger(total) || index < 0 || total < 1 || index >= total || !chunk) {
      sendFailure(req, res, 400, "Chunk upload is incomplete.");
      return;
    }
    if (chunk.size < 1 || chunk.size > CHUNK_BYTES) {
      sendFailure(req, res, 400, "Each chunk must be 3 MB or less.");
      return;
    }
    if (!Number.isInteger(expectedSize) || expectedSize < 1 || !/^[0-9a-f]{64}$/.test(expectedSha256)) {
      sendFailure(req, res, 400, "Chunk upload is missing its size or hash.");
      return;
    }
    await ensureImportGuardTables();
    const done = await pool.query("SELECT 1 FROM replit_import_uploads WHERE upload_id = $1 AND sid = $2", [uploadId, sid]);
    if (done.rowCount) {
      finishUi(req, res);
      return;
    }
    await withLongQuery((query) => query(
      `INSERT INTO replit_import_chunks (upload_id, chunk_index, sid, kind, total, expected_size, expected_sha256, bytes)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       ON CONFLICT (upload_id, chunk_index) DO UPDATE SET bytes = EXCLUDED.bytes, created_at = now()`,
      [uploadId, index, sid, kind, total, expectedSize, expectedSha256, chunk.buffer],
    ));
    await logImportCall({
      mode,
      counts: { uploadId, index, total, chunkBytes: chunk.size },
      status: 200,
      ip: requestIp(req),
    });
    const stored = await pool.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM replit_import_chunks WHERE upload_id = $1 AND sid = $2",
      [uploadId, sid],
    );
    if (Number(stored.rows[0]?.count ?? 0) < total) {
      res.json({ complete: false, received: Number(stored.rows[0]?.count ?? 0), total });
      return;
    }
    const rows = await withLongQuery((query) => query<{ chunk_index: number; bytes: Buffer }>(
      "SELECT chunk_index, bytes FROM replit_import_chunks WHERE upload_id = $1 AND sid = $2 ORDER BY chunk_index",
      [uploadId, sid],
    ));
    const assembled = Buffer.concat(rows.rows.map((row) => row.bytes));
    const hash = createHash("sha256").update(assembled).digest("hex");
    if (assembled.length !== expectedSize || hash !== expectedSha256) {
      await clearUpload(uploadId);
      await saveUiState(sid, { lastResult: "Assembled file did not match its size or hash." });
      finishUi(req, res, 400);
      return;
    }
    if (kind === "zip") await processZipFile(sid, assembled, requestIp(req));
    else await processDataFile(sid, assembled, dryRun, requestIp(req));
    await pool.query(
      "INSERT INTO replit_import_uploads (upload_id, sid) VALUES ($1, $2) ON CONFLICT (upload_id) DO NOTHING",
      [uploadId, sid],
    );
    await clearUpload(uploadId);
    finishUi(req, res);
  });

  app.post(["/admin/import-replit/files-done", "/api/admin/import-ui/files-done"], async (req, res) => {
    if (!await requireManager(req, res, "files-done")) return;
    if (!await requireUiToken(req, res, "files-done")) return;
    const sid = getSessionId(req)!;
    const locks = await importLockState();
    if (locks.filesLocked) {
      await logImportCall({ mode: "files-done", counts: {}, status: 410, ip: requestIp(req) });
      await saveUiState(sid, { lastResult: "File import is locked." });
      finishUi(req, res, 410);
      return;
    }
    await lockFileImport();
    await logImportCall({ mode: "files-done", counts: { filesLocked: true }, status: 200, ip: requestIp(req) });
    await saveUiState(sid, { lastResult: "Documents finished. File import is locked." });
    finishUi(req, res);
  });

  app.use("/admin/import-replit", (error: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) {
      next(error);
      return;
    }
    const message = error instanceof Error ? error.message : "Upload failed.";
    res.status(400).type("html").send(pageShell("Upload failed", `<p>${escapeHtml(message)}</p><p><a href="/admin/import-replit">Back</a></p>`));
  });
}
