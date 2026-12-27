import { createHash, timingSafeEqual } from "node:crypto";
import { pool } from "@workspace/db";
import { storeImportedObject } from "./localObjectStore";

type QueryClient = {
  query: typeof pool.query;
};

export const IMPORT_TOKEN_SHA256 = "9dd112afb2da7ca903636863b31feb8820c3a4fb707ecc2172015b3a7c5668f6";

const SKIP_TABLES = new Set([
  "sessions",
  "account_recovery_tokens",
  "recovery_request_windows",
  "login_attempt_windows",
  "app_runtime_secrets",
  "local_stored_objects",
  "replit_import_state",
  "replit_import_log",
  "replit_import_token_windows",
  "replit_import_ui_state",
  "replit_import_chunks",
  "replit_import_uploads",
]);

export const IMPORT_EXPIRES_AT = "2027-01-03T23:59:59.000Z";
export const IMPORT_TOKEN_FAILURE_LIMIT = 5;
export const IMPORT_TOKEN_FAILURE_WINDOW_MS = 60 * 60 * 1000;

export function importRouteExpired(now = Date.now()): boolean {
  return now > Date.parse(IMPORT_EXPIRES_AT);
}

const OWNER_EMAIL = "michelle.thompson@unique-homecare.co.uk";

type Row = Record<string, unknown>;
type TableSummary = {
  rowsReceived: number;
  wouldInsert: number;
  wouldUpdate: number;
  insertedOrUpdated: number;
  unknownColumnsDropped: string[];
  errors: string[];
};

export function importTokenAccepted(header: string | undefined): boolean {
  if (!header) return false;
  const digest = createHash("sha256").update(header).digest();
  const expected = Buffer.from(IMPORT_TOKEN_SHA256, "hex");
  return digest.length === expected.length && timingSafeEqual(digest, expected);
}

function snakeCase(name: string): string {
  return name.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : value == null ? "" : String(value).trim();
}

function isOwner(row: { email?: unknown; first_name?: unknown; last_name?: unknown; role?: unknown }): boolean {
  const email = text(row.email).toLowerCase();
  const name = `${text(row.first_name)} ${text(row.last_name)}`.trim().toLowerCase();
  return email === OWNER_EMAIL || (name === "michelle thompson" && text(row.role) === "admin");
}

async function loadSchema(client: QueryClient) {
  const columns = await client.query<{ table_name: string; column_name: string; data_type: string }>(`
    select table_name, column_name, data_type
    from information_schema.columns
    where table_schema = 'public'
  `);
  const keys = await client.query<{ table_name: string; column_name: string }>(`
    select tc.table_name, kcu.column_name
    from information_schema.table_constraints tc
    join information_schema.key_column_usage kcu on tc.constraint_name = kcu.constraint_name
    where tc.table_schema = 'public' and tc.constraint_type = 'PRIMARY KEY'
    order by tc.table_name, kcu.ordinal_position
  `);
  const fks = await client.query<{ table_name: string; column_name: string; foreign_table: string }>(`
    select tc.table_name, kcu.column_name, ccu.table_name as foreign_table
    from information_schema.table_constraints tc
    join information_schema.key_column_usage kcu on tc.constraint_name = kcu.constraint_name
    join information_schema.constraint_column_usage ccu on ccu.constraint_name = tc.constraint_name
    where tc.table_schema = 'public' and tc.constraint_type = 'FOREIGN KEY'
  `);
  const byTable = new Map<string, Map<string, string>>();
  for (const column of columns.rows) {
    const table = byTable.get(column.table_name) ?? new Map<string, string>();
    table.set(column.column_name, column.data_type);
    byTable.set(column.table_name, table);
  }
  const primaryKeys = new Map<string, string[]>();
  for (const key of keys.rows) {
    const list = primaryKeys.get(key.table_name) ?? [];
    list.push(key.column_name);
    primaryKeys.set(key.table_name, list);
  }
  return { byTable, primaryKeys, foreignKeys: fks.rows };
}

function arrayValue(value: unknown): unknown {
  if (Array.isArray(value) || value == null) return value;
  if (typeof value !== "string") return value;
  const trimmed = value.trim();
  if (!trimmed) return [];
  if (trimmed.startsWith("[")) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      if (Array.isArray(parsed)) return parsed;
    } catch {
      return value;
    }
  }
  return value;
}

function normalizeRow(row: Row, columns: Map<string, string>, dropped: Set<string>): Row {
  const normalized: Row = {};
  for (const [rawKey, rawValue] of Object.entries(row)) {
    const key = columns.has(rawKey) ? rawKey : snakeCase(rawKey);
    if (!columns.has(key)) {
      dropped.add(rawKey);
      continue;
    }
    const type = columns.get(key);
    if ((type === "json" || type === "jsonb") && typeof rawValue === "string" && rawValue.trim()) {
      try {
        normalized[key] = JSON.parse(rawValue);
      } catch {
        normalized[key] = rawValue;
      }
    } else if (type === "ARRAY") {
      normalized[key] = arrayValue(rawValue);
    } else {
      normalized[key] = rawValue;
    }
  }
  return normalized;
}

function matchUser(incoming: Row, existing: Row[]): Row | undefined {
  const code = text(incoming.staff_code).toUpperCase();
  const email = text(incoming.email).toLowerCase();
  const name = `${text(incoming.first_name)} ${text(incoming.last_name)}`.trim().toLowerCase();
  return existing.find((row) => code && text(row.staff_code).toUpperCase() === code)
    ?? existing.find((row) => email && text(row.email).toLowerCase() === email)
    ?? existing.find((row) => name && `${text(row.first_name)} ${text(row.last_name)}`.trim().toLowerCase() === name);
}

function matchPerson(incoming: Row, existing: Row[]): Row | undefined {
  const email = text(incoming.email).toLowerCase();
  const name = text(incoming.name).toLowerCase();
  return existing.find((row) => email && text(row.email).toLowerCase() === email)
    ?? existing.find((row) => name && text(row.name).toLowerCase() === name);
}

export async function importReplitTables(input: { tables?: Record<string, Row[]>; dryRun?: boolean }) {
  const tables = input.tables ?? {};
  const dryRun = input.dryRun !== false;
  const client = await pool.connect();
  const summary: Record<string, TableSummary> = {};
  const unknownTables: string[] = [];
  try {
    const schema = await loadSchema(client);
    const existingUsers = (await client.query<Row>("select * from users")).rows;
    const existingPeople = schema.byTable.has("personnel")
      ? (await client.query<Row>("select * from personnel")).rows
      : [];
    const userRemap = new Map<string, string>();
    const personRemap = new Map<string, string>();

    for (const [tableName, rows] of Object.entries(tables)) {
      if (!Array.isArray(rows)) {
        unknownTables.push(tableName);
        continue;
      }
      if (SKIP_TABLES.has(tableName) || !schema.byTable.has(tableName)) {
        if (!SKIP_TABLES.has(tableName)) unknownTables.push(tableName);
        summary[tableName] = {
          rowsReceived: rows.length,
          wouldInsert: 0,
          wouldUpdate: 0,
          insertedOrUpdated: 0,
          unknownColumnsDropped: [],
          errors: [SKIP_TABLES.has(tableName) ? "Skipped transient or local-only table." : "Unknown table."],
        };
      }
    }

    const userRows = Array.isArray(tables.users) ? tables.users : [];
    for (const raw of userRows) {
      const dropped = new Set<string>();
      const row = normalizeRow(raw, schema.byTable.get("users")!, dropped);
      const replitId = text(row.id);
      const matched = matchUser(row, existingUsers);
      if (matched) userRemap.set(replitId, text(matched.id));
      else userRemap.set(replitId, replitId);
    }

    const personRows = Array.isArray(tables.personnel) ? tables.personnel : [];
    for (const raw of personRows) {
      const row = normalizeRow(raw, schema.byTable.get("personnel") ?? new Map(), new Set());
      const replitId = text(row.id);
      const matched = matchPerson(row, existingPeople);
      personRemap.set(replitId, matched ? text(matched.id) : replitId);
    }

    const pending = new Set(Object.keys(tables).filter((name) => schema.byTable.has(name) && !SKIP_TABLES.has(name)));
    const ordered: string[] = [];
    while (pending.size) {
      const ready = [...pending].filter((name) =>
        schema.foreignKeys
          .filter((fk) => fk.table_name === name && fk.foreign_table !== name)
          .every((fk) => !pending.has(fk.foreign_table)),
      );
      if (!ready.length) {
        ordered.push(...pending);
        break;
      }
      ready.sort();
      for (const name of ready) {
        ordered.push(name);
        pending.delete(name);
      }
    }

    await client.query("SET statement_timeout = 120000");
    await client.query("begin");
    try {
      for (const tableName of ordered) {
        const rows = tables[tableName] ?? [];
        const columns = schema.byTable.get(tableName)!;
        const primaryKey = schema.primaryKeys.get(tableName) ?? [];
        const dropped = new Set<string>();
        const tableSummary: TableSummary = {
          rowsReceived: rows.length,
          wouldInsert: 0,
          wouldUpdate: 0,
          insertedOrUpdated: 0,
          unknownColumnsDropped: [],
          errors: [],
        };
        summary[tableName] = tableSummary;

        for (const raw of rows) {
          try {
            await client.query("savepoint import_row");
            const row = normalizeRow(raw, columns, dropped);
            if (tableName === "users") {
              const targetId = userRemap.get(text(row.id)) ?? text(row.id);
              row.id = targetId;
              const existing = existingUsers.find((item) => text(item.id) === targetId);
              if (existing && isOwner(existing)) {
                row.password_hash = existing.password_hash;
                row.force_password_change = existing.force_password_change;
                row.staff_code = existing.staff_code;
                row.role = "admin";
              }
            }
            if (tableName === "personnel") {
              row.id = personRemap.get(text(row.id)) ?? row.id;
            }
            for (const fk of schema.foreignKeys.filter((item) => item.table_name === tableName)) {
              const current = row[fk.column_name];
              if (current == null) continue;
              if (fk.foreign_table === "users" && userRemap.has(text(current))) row[fk.column_name] = userRemap.get(text(current));
              if (fk.foreign_table === "personnel" && personRemap.has(text(current))) row[fk.column_name] = personRemap.get(text(current));
            }
            if (primaryKey.some((key) => row[key] == null || row[key] === "")) {
              throw new Error("Missing primary key.");
            }
            const where = primaryKey.map((key, index) => `${key} = $${index + 1}`).join(" and ");
            const existing = await client.query(`select 1 from ${tableName} where ${where} limit 1`, primaryKey.map((key) => row[key]));
            if (existing.rowCount) tableSummary.wouldUpdate++;
            else tableSummary.wouldInsert++;
            const entries = Object.entries(row).filter(([key]) => columns.has(key));
            const names = entries.map(([key]) => key);
            const values = entries.map(([name, value]) => {
              const type = columns.get(name);
              if (type === "ARRAY") return value;
              return value !== null && typeof value === "object" ? JSON.stringify(value) : value;
            });
            const placeholders = names.map((name, index) => {
              const type = columns.get(name);
              return type === "json" || type === "jsonb" ? `$${index + 1}::jsonb` : `$${index + 1}`;
            });
            const updates = names.filter((name) => !primaryKey.includes(name)).map((name) => `${name} = excluded.${name}`);
            await client.query(
              `insert into ${tableName} (${names.join(", ")}) values (${placeholders.join(", ")})
               on conflict (${primaryKey.join(", ")}) do update set ${updates.join(", ") || `${primaryKey[0]} = excluded.${primaryKey[0]}`}`,
              values,
            );
            if (!dryRun) tableSummary.insertedOrUpdated++;
            await client.query("release savepoint import_row");
          } catch (error) {
            await client.query("rollback to savepoint import_row").catch(() => undefined);
            tableSummary.errors.push(error instanceof Error ? error.message : "Row import failed.");
          }
        }
        tableSummary.unknownColumnsDropped = [...dropped];
        if (tableSummary.errors.length) throw new Error(`${tableName} import failed: ${tableSummary.errors[0]}`);
      }

      if (dryRun) {
        await client.query("rollback");
      } else {
        const serials = await client.query<{ table_name: string; column_name: string }>(`
          select table_name, column_name
          from information_schema.columns
          where table_schema = 'public' and column_default like 'nextval(%'
        `);
        for (const serial of serials.rows) {
          if (!ordered.includes(serial.table_name)) continue;
          await client.query(
            `select setval(pg_get_serial_sequence($1, $2), coalesce((select max(${serial.column_name}) from ${serial.table_name}), 1), true)`,
            [serial.table_name, serial.column_name],
          );
        }
        await client.query("commit");
      }
    } catch (error) {
      await client.query("rollback");
      throw error;
    }

    return { dryRun, unknownTables, tables: summary };
  } finally {
    client.release();
  }
}

export async function importStatus() {
  const tables = await pool.query<{ table_name: string }>(`
    select table_name from information_schema.tables
    where table_schema = 'public' and table_type = 'BASE TABLE'
    order by table_name
  `);
  const counts: Record<string, number> = {};
  for (const table of tables.rows) {
    const result = await pool.query<{ count: string }>(`select count(*)::text as count from ${table.table_name}`);
    counts[table.table_name] = Number(result.rows[0]?.count ?? 0);
  }
  return { counts, understoodTables: tables.rows.map((row) => row.table_name).filter((name) => !SKIP_TABLES.has(name)) };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function privateObjectPrefix(): string {
  return (process.env.PRIVATE_OBJECT_DIR?.trim() || "/local-bucket/private").replace(/^\/+|\/+$/g, "");
}

function decodeKey(raw: string): string {
  try {
    return decodeURIComponent(raw.trim());
  } catch {
    return raw.trim();
  }
}

export type ResolvedImportKey = {
  objectKey: string;
  kind: "document" | "personnel" | "safeguarding" | "care-plan" | "client-source";
  documentId?: string;
};

export function resolveImportObjectKey(rawKey: string): ResolvedImportKey {
  let key = decodeKey(rawKey).replaceAll("\\", "/");
  if (!key || key.includes("..") || key.includes("\0")) throw new Error("Invalid object key.");

  if (key.startsWith("https://storage.googleapis.com/")) {
    const url = new URL(key);
    key = url.pathname;
  }
  const privateMarker = key.includes("/.private/") ? "/.private/" : key.includes("/private/") ? "/private/" : "";
  if (privateMarker && !key.startsWith("/objects/") && !key.startsWith("objects/")) {
    key = key.slice(key.indexOf(privateMarker) + privateMarker.length);
  }

  const prefix = privateObjectPrefix();
  const personnelMatch = key.match(/(?:^|\/)personnel\/([0-9a-f-]{36})$/i);
  if (personnelMatch) {
    return { objectKey: `${prefix}/personnel/${personnelMatch[1]}`, kind: "personnel", documentId: personnelMatch[1] };
  }
  const safeguardingMatch = key.match(/(?:^|\/)safeguarding\/([0-9a-f-]{36})$/i);
  if (safeguardingMatch) {
    return { objectKey: `${prefix}/safeguarding/${safeguardingMatch[1]}`, kind: "safeguarding", documentId: safeguardingMatch[1] };
  }
  if (UUID.test(key)) {
    return { objectKey: `${prefix}/personnel/${key}`, kind: "personnel", documentId: key };
  }

  if (key.startsWith("/objects/")) key = key.slice("/objects/".length);
  else if (key.startsWith("objects/")) key = key.slice("objects/".length);
  key = key.replace(/^\/+/, "");

  if (key.startsWith(`${prefix}/`)) {
    const rest = key.slice(prefix.length + 1);
    if (rest.startsWith("care-plans/")) return { objectKey: key, kind: "care-plan", documentId: rest.slice("care-plans/".length) };
    if (rest.startsWith("client-source-documents/")) return { objectKey: key, kind: "client-source", documentId: rest.slice("client-source-documents/".length) };
    return { objectKey: key, kind: "document" };
  }

  if (key.startsWith("care-plans/")) return { objectKey: `${prefix}/${key}`, kind: "care-plan", documentId: key.slice("care-plans/".length) };
  if (key.startsWith("client-source-documents/")) {
    return { objectKey: `${prefix}/${key}`, kind: "client-source", documentId: key.slice("client-source-documents/".length) };
  }
  if (!key || key.startsWith("/") || key.includes("..")) throw new Error("Invalid object key.");
  return { objectKey: `${prefix}/${key}`, kind: "document" };
}

async function lookupPrivateFile(kind: "personnel" | "safeguarding", id: string) {
  const table = kind === "personnel" ? "personnel_documents" : "safeguarding_documents";
  const exists = await pool.query<{ exists: boolean }>(
    "SELECT EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = $1) AS exists",
    [table],
  );
  if (!exists.rows[0]?.exists) return null;
  const result = await pool.query<{ id: string; generation: string | null; content_type: string | null }>(
    `SELECT id, generation, content_type FROM ${table} WHERE id = $1`,
    [id],
  );
  return result.rows[0] ?? null;
}

export async function importStoredFile(input: {
  key: string;
  bytes: Buffer;
  contentType: string;
}): Promise<{ objectKey: string; size: number; generation: string; contentType: string; kind: string }> {
  if (!input.bytes.length) throw new Error("Empty upload.");
  let resolved = resolveImportObjectKey(input.key);

  if (resolved.kind === "personnel" && resolved.documentId && UUID.test(input.key.trim())) {
    const personnel = await lookupPrivateFile("personnel", resolved.documentId);
    const safeguarding = personnel ? null : await lookupPrivateFile("safeguarding", resolved.documentId);
    if (!personnel && safeguarding) {
      resolved = {
        objectKey: `${privateObjectPrefix()}/safeguarding/${resolved.documentId}`,
        kind: "safeguarding",
        documentId: resolved.documentId,
      };
    }
  }

  let generation = createHash("sha256").update(input.bytes).digest("hex").slice(0, 32);
  let contentType = input.contentType || "application/octet-stream";
  if ((resolved.kind === "personnel" || resolved.kind === "safeguarding") && resolved.documentId) {
    const row = await lookupPrivateFile(resolved.kind, resolved.documentId);
    if (row?.generation) generation = row.generation;
    if (row?.content_type) contentType = input.contentType || row.content_type;
    if (row && !row.generation) {
      const table = resolved.kind === "personnel" ? "personnel_documents" : "safeguarding_documents";
      await pool.query(`UPDATE ${table} SET generation = $1 WHERE id = $2 AND generation IS NULL`, [generation, resolved.documentId]);
    }
  }

  await storeImportedObject({
    objectKey: resolved.objectKey,
    bytes: input.bytes,
    contentType,
    generation,
  });
  return {
    objectKey: resolved.objectKey,
    size: input.bytes.length,
    generation,
    contentType,
    kind: resolved.kind,
  };
}
