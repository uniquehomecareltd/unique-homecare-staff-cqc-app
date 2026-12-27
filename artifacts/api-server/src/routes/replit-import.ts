import { Router, type IRouter, type Request, type Response } from "express";
import { db, usersTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import { importReplitTables, importStatus, importStoredFile } from "../lib/replitImport";
import {
  authorizeImportRequest,
  importLockState,
  lockFileImport,
  lockRowImport,
  logImportCall,
  type ImportMode,
} from "../lib/replitImportGuard";

const router: IRouter = Router();

function requestIp(req: Request): string {
  return req.ip ?? "unknown";
}

async function requireManagerSession(req: Request, res: Response, mode: ImportMode): Promise<boolean> {
  if (!req.isAuthenticated()) {
    await logImportCall({ mode, counts: {}, status: 401, ip: requestIp(req) });
    res.status(401).json({ error: "Not authenticated." });
    return false;
  }
  const [user] = await db.select({ role: usersTable.role, archivedAt: usersTable.archivedAt }).from(usersTable)
    .where(eq(usersTable.id, req.user.id));
  if (user?.role !== "admin" || user.archivedAt) {
    await logImportCall({ mode, counts: {}, status: 403, ip: requestIp(req) });
    res.status(403).json({ error: "Manager access required." });
    return false;
  }
  return true;
}

function importCounts(result: Awaited<ReturnType<typeof importReplitTables>>): Record<string, unknown> {
  const tables: Record<string, { rowsReceived: number; wouldInsert: number; wouldUpdate: number; insertedOrUpdated: number; errors: number }> = {};
  let rowsReceived = 0;
  let insertedOrUpdated = 0;
  for (const [name, table] of Object.entries(result.tables)) {
    tables[name] = {
      rowsReceived: table.rowsReceived,
      wouldInsert: table.wouldInsert,
      wouldUpdate: table.wouldUpdate,
      insertedOrUpdated: table.insertedOrUpdated,
      errors: table.errors.length,
    };
    rowsReceived += table.rowsReceived;
    insertedOrUpdated += table.insertedOrUpdated;
  }
  return { dryRun: result.dryRun, rowsReceived, insertedOrUpdated, unknownTables: result.unknownTables.length, tables };
}

async function rejectLocked(req: Request, res: Response, mode: ImportMode, locked: boolean, error: string): Promise<boolean> {
  if (!locked) return false;
  await logImportCall({ mode, counts: {}, status: 410, ip: requestIp(req) });
  res.status(410).json({ error });
  return true;
}

router.get("/admin/import-replit/status", async (req: Request, res: Response) => {
  if (!await requireManagerSession(req, res, "status")) return;
  const auth = await authorizeImportRequest({
    ip: requestIp(req),
    token: req.header("x-import-token") ?? undefined,
    mode: "status",
  });
  if (!auth.ok) {
    res.status(auth.status).json({ error: auth.error });
    return;
  }
  const [status, locks] = await Promise.all([importStatus(), importLockState()]);
  const counts = {
    tables: Object.keys(status.counts).length,
    rows: Object.values(status.counts).reduce((sum, count) => sum + count, 0),
    rowsLocked: locks.rowsLocked,
    filesLocked: locks.filesLocked,
  };
  await logImportCall({ mode: "status", counts, status: 200, ip: requestIp(req) });
  res.json({ ...status, ...locks, expiresAt: "2027-01-03T23:59:59.000Z" });
});

router.post("/admin/import-replit/file", async (req: Request, res: Response) => {
  if (!await requireManagerSession(req, res, "file")) return;
  const auth = await authorizeImportRequest({
    ip: requestIp(req),
    token: req.header("x-import-token") ?? undefined,
    mode: "file",
  });
  if (!auth.ok) {
    res.status(auth.status).json({ error: auth.error });
    return;
  }
  const locks = await importLockState();
  if (await rejectLocked(req, res, "file", locks.filesLocked, "File import is locked.")) return;

  const key = typeof req.query.key === "string" ? req.query.key : "";
  const bytes = Buffer.isBuffer(req.body) ? req.body : Buffer.from(req.body ?? []);
  const contentType = typeof req.headers["content-type"] === "string" ? req.headers["content-type"] : "application/octet-stream";
  try {
    const stored = await importStoredFile({ key, bytes, contentType });
    await logImportCall({
      mode: "file",
      counts: { key: stored.objectKey, size: stored.size, kind: stored.kind },
      status: 200,
      ip: requestIp(req),
    });
    res.json({ ok: true, ...stored });
  } catch (error) {
    await logImportCall({ mode: "file", counts: { key }, status: 400, ip: requestIp(req) });
    res.status(400).json({ error: error instanceof Error ? error.message : "File import failed." });
  }
});

router.post("/admin/import-replit/files-done", async (req: Request, res: Response) => {
  if (!await requireManagerSession(req, res, "files-done")) return;
  const auth = await authorizeImportRequest({
    ip: requestIp(req),
    token: req.header("x-import-token") ?? undefined,
    mode: "files-done",
  });
  if (!auth.ok) {
    res.status(auth.status).json({ error: auth.error });
    return;
  }
  const locks = await importLockState();
  if (await rejectLocked(req, res, "files-done", locks.filesLocked, "File import is locked.")) return;
  await lockFileImport();
  await logImportCall({ mode: "files-done", counts: { filesLocked: true }, status: 200, ip: requestIp(req) });
  res.json({ ok: true, filesLocked: true });
});

router.post("/admin/import-replit", async (req: Request, res: Response) => {
  const dryRun = req.body?.dryRun !== false;
  const mode: ImportMode = dryRun ? "dry-run" : "import";
  if (!await requireManagerSession(req, res, mode)) return;
  const auth = await authorizeImportRequest({
    ip: requestIp(req),
    token: req.header("x-import-token") ?? undefined,
    mode,
  });
  if (!auth.ok) {
    res.status(auth.status).json({ error: auth.error });
    return;
  }
  if (!dryRun) {
    const locks = await importLockState();
    if (await rejectLocked(req, res, "import", locks.rowsLocked, "Row import is locked.")) return;
  }
  try {
    const result = await importReplitTables({ tables: req.body?.tables, dryRun });
    const failed = Object.values(result.tables).some((table) => table.errors.length > 0 && !table.errors.every((error) => error.startsWith("Skipped") || error === "Unknown table."));
    const status = failed && !dryRun ? 400 : 200;
    if (!dryRun && status === 200) await lockRowImport();
    await logImportCall({ mode, counts: importCounts(result), status, ip: requestIp(req) });
    res.status(status).json(result);
  } catch (error) {
    await logImportCall({ mode, counts: {}, status: 400, ip: requestIp(req) });
    res.status(400).json({ error: error instanceof Error ? error.message : "Import failed." });
  }
});

export default router;
