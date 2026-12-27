import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pool } from "@workspace/db";
import { logger } from "./logger";

function migrationsDir(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(process.cwd(), "lib/db/migrations"),
    path.resolve(process.cwd(), "../lib/db/migrations"),
    path.resolve(process.cwd(), "../../lib/db/migrations"),
    path.resolve(here, "../../../lib/db/migrations"),
    path.resolve(here, "../../../../lib/db/migrations"),
  ];
  return candidates.find((dir) => existsSync(path.join(dir, "000_baseline.sql"))) ?? candidates[0];
}

async function usersTableExists(): Promise<boolean> {
  const result = await pool.query<{ exists: boolean }>(
    "SELECT EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'users') AS exists",
  );
  return Boolean(result.rows[0]?.exists);
}

async function applySqlFile(filePath: string): Promise<void> {
  const sqlText = await readFile(filePath, "utf8");
  await pool.query(sqlText);
}

export async function ensureRuntimeSecrets(): Promise<void> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS app_runtime_secrets (
      name text PRIMARY KEY,
      value text NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now()
    )
  `);

  if (process.env.SESSION_SECRET?.trim()) return;

  const existing = await pool.query<{ value: string }>(
    "SELECT value FROM app_runtime_secrets WHERE name = $1",
    ["SESSION_SECRET"],
  );
  if (existing.rows[0]?.value) {
    process.env.SESSION_SECRET = existing.rows[0].value;
    return;
  }

  const generated = randomBytes(48).toString("hex");
  await pool.query(
    `INSERT INTO app_runtime_secrets (name, value) VALUES ($1, $2)
     ON CONFLICT (name) DO NOTHING`,
    ["SESSION_SECRET", generated],
  );
  const stored = await pool.query<{ value: string }>(
    "SELECT value FROM app_runtime_secrets WHERE name = $1",
    ["SESSION_SECRET"],
  );
  process.env.SESSION_SECRET = stored.rows[0]?.value || generated;
}

export async function bootstrapSchema(): Promise<{ importedExisting: boolean }> {
  const dir = migrationsDir();
  const importedExisting = await usersTableExists();

  if (!importedExisting) {
    logger.info("users table is absent — applying baseline schema");
    await applySqlFile(path.join(dir, "000_baseline.sql"));
  } else {
    logger.info("users table already exists — skipping baseline CREATE TABLE");
  }

  const files = (await readdir(dir).catch(() => []))
    .filter((file) => file.endsWith(".sql") && file !== "000_baseline.sql")
    .sort();
  for (const file of files) {
    try {
      await applySqlFile(path.join(dir, file));
    } catch (error) {
      logger.warn({ err: error, file }, "Additive migration skipped or already applied");
    }
  }

  await pool.query(`
    CREATE TABLE IF NOT EXISTS local_stored_objects (
      object_key text PRIMARY KEY,
      content_type text,
      size_bytes integer NOT NULL,
      generation text NOT NULL,
      metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
      bytes bytea NOT NULL,
      updated_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS replit_import_state (
      id integer PRIMARY KEY,
      rows_locked boolean NOT NULL DEFAULT false,
      files_locked boolean NOT NULL DEFAULT false,
      rows_locked_at timestamptz,
      files_locked_at timestamptz
    )
  `);
  await pool.query(`
    INSERT INTO replit_import_state (id) VALUES (1)
    ON CONFLICT (id) DO NOTHING
  `);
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
  await ensureRuntimeSecrets();
  return { importedExisting };
}
