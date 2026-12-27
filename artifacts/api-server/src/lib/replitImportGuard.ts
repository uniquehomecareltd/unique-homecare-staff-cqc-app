import { createHash } from "node:crypto";
import { pool } from "@workspace/db";
import { logger } from "./logger";
import {
  IMPORT_TOKEN_FAILURE_LIMIT,
  IMPORT_TOKEN_FAILURE_WINDOW_MS,
  importRouteExpired,
  importTokenAccepted,
} from "./replitImport";

export type ImportMode = "status" | "dry-run" | "import" | "file" | "zip" | "files-done" | "page";

export async function ensureImportGuardTables(): Promise<void> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS replit_import_state (
      id integer PRIMARY KEY,
      rows_locked boolean NOT NULL DEFAULT false,
      files_locked boolean NOT NULL DEFAULT false,
      rows_locked_at timestamptz,
      files_locked_at timestamptz
    )
  `);
  await pool.query(`INSERT INTO replit_import_state (id) VALUES (1) ON CONFLICT (id) DO NOTHING`);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS replit_import_log (
      id serial PRIMARY KEY,
      called_at timestamptz NOT NULL DEFAULT now(),
      mode text NOT NULL,
      counts jsonb NOT NULL DEFAULT '{}'::jsonb,
      status integer NOT NULL,
      ip text
    )
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS replit_import_token_windows (
      key varchar(64) PRIMARY KEY,
      count integer NOT NULL,
      expires_at timestamptz NOT NULL
    )
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS replit_import_ui_state (
      sid text PRIMARY KEY,
      token_ok boolean NOT NULL DEFAULT false,
      dry_run_sha256 text,
      last_result text,
      updated_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS replit_import_chunks (
      upload_id text NOT NULL,
      chunk_index integer NOT NULL,
      sid text NOT NULL,
      kind text NOT NULL,
      total integer NOT NULL,
      expected_size integer NOT NULL,
      expected_sha256 text NOT NULL,
      bytes bytea NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (upload_id, chunk_index)
    )
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS replit_import_uploads (
      upload_id text PRIMARY KEY,
      sid text NOT NULL,
      completed_at timestamptz NOT NULL DEFAULT now()
    )
  `);
}

function tokenAttemptKey(ip: string): string {
  return createHash("sha256").update(ip || "unknown").digest("hex");
}

export async function importTokenAttemptAllowed(ip: string): Promise<boolean> {
  await ensureImportGuardTables();
  const key = tokenAttemptKey(ip);
  return pool.connect().then(async (client) => {
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(724019, 3)");
      await client.query("DELETE FROM replit_import_token_windows WHERE expires_at <= clock_timestamp()");
      const existing = await client.query<{ count: number }>(
        "SELECT count FROM replit_import_token_windows WHERE key = $1",
        [key],
      );
      await client.query("COMMIT");
      return Number(existing.rows[0]?.count ?? 0) < IMPORT_TOKEN_FAILURE_LIMIT;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  });
}

export async function recordFailedImportToken(ip: string): Promise<void> {
  await ensureImportGuardTables();
  const key = tokenAttemptKey(ip);
  await pool.query(
    `INSERT INTO replit_import_token_windows AS windows (key, count, expires_at)
     VALUES ($1, 1, clock_timestamp() + ($2 * interval '1 millisecond'))
     ON CONFLICT (key) DO UPDATE SET
       count = CASE WHEN windows.expires_at <= clock_timestamp() THEN 1 ELSE windows.count + 1 END,
       expires_at = CASE WHEN windows.expires_at <= clock_timestamp() THEN EXCLUDED.expires_at ELSE windows.expires_at END`,
    [key, IMPORT_TOKEN_FAILURE_WINDOW_MS],
  );
}

export async function clearFailedImportTokens(ip: string): Promise<void> {
  await ensureImportGuardTables();
  await pool.query("DELETE FROM replit_import_token_windows WHERE key = $1", [tokenAttemptKey(ip)]);
}

export async function importLockState(): Promise<{ rowsLocked: boolean; filesLocked: boolean }> {
  await ensureImportGuardTables();
  const result = await pool.query<{ rows_locked: boolean; files_locked: boolean }>(
    "SELECT rows_locked, files_locked FROM replit_import_state WHERE id = 1",
  );
  return {
    rowsLocked: Boolean(result.rows[0]?.rows_locked),
    filesLocked: Boolean(result.rows[0]?.files_locked),
  };
}

export async function lockRowImport(): Promise<void> {
  await ensureImportGuardTables();
  await pool.query(
    "UPDATE replit_import_state SET rows_locked = true, rows_locked_at = clock_timestamp() WHERE id = 1",
  );
}

export async function lockFileImport(): Promise<void> {
  await ensureImportGuardTables();
  await pool.query(
    "UPDATE replit_import_state SET files_locked = true, files_locked_at = clock_timestamp() WHERE id = 1",
  );
}

export async function logImportCall(input: {
  mode: ImportMode;
  counts: Record<string, unknown>;
  status: number;
  ip: string;
}): Promise<void> {
  const calledAt = new Date().toISOString();
  logger.info({ calledAt, mode: input.mode, counts: input.counts, status: input.status }, "Replit import call");
  try {
    await ensureImportGuardTables();
    await pool.query(
      "INSERT INTO replit_import_log (called_at, mode, counts, status, ip) VALUES ($1, $2, $3::jsonb, $4, $5)",
      [calledAt, input.mode, JSON.stringify(input.counts), input.status, input.ip],
    );
  } catch (error) {
    logger.error({ err: error }, "Could not persist Replit import log");
  }
}

export async function authorizeImportRequest(input: {
  ip: string;
  token: string | undefined;
  mode: ImportMode;
}): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
  if (importRouteExpired()) {
    await logImportCall({ mode: input.mode, counts: {}, status: 410, ip: input.ip });
    return { ok: false, status: 410, error: "Import route has expired." };
  }
  if (!await importTokenAttemptAllowed(input.ip)) {
    await logImportCall({ mode: input.mode, counts: { failedTokenAttempts: IMPORT_TOKEN_FAILURE_LIMIT }, status: 429, ip: input.ip });
    return { ok: false, status: 429, error: "Too many failed import token attempts." };
  }
  if (!importTokenAccepted(input.token)) {
    await recordFailedImportToken(input.ip);
    await logImportCall({ mode: input.mode, counts: {}, status: 401, ip: input.ip });
    return { ok: false, status: 401, error: "Import token rejected." };
  }
  await clearFailedImportTokens(input.ip);
  return { ok: true };
}
