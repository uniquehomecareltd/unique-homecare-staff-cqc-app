import { createHash, randomUUID } from "node:crypto";
import { createReadStream, existsSync } from "node:fs";
import { mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { pool } from "@workspace/db";

export type StoredMetadata = {
  contentType?: string;
  size?: string | number;
  generation?: string;
  metadata?: Record<string, string>;
};

type StoredRow = {
  object_key: string;
  content_type: string | null;
  size_bytes: number;
  generation: string;
  metadata: Record<string, string> | null;
  bytes: Buffer;
};

const pendingUploads = new Map<string, { bucketName: string; objectName: string; expiresAt: number }>();

function productionFilesystem(): boolean {
  return process.env.NODE_ENV === "production"
    || process.env.HOMECARE_SERVERLESS === "1"
    || Boolean(process.env.CURSOR_APP_ID?.trim());
}

export function uploadDir(): string {
  const configured = process.env.UPLOAD_DIR?.trim();
  if (configured) return path.resolve(configured);
  // Serverless hosts mount the app directory read-only. Keep durable bytes in
  // PostgreSQL and use the temp directory only as an optional cache.
  if (productionFilesystem()) return path.join(tmpdir(), "homecare-uploads");
  return path.resolve("data/uploads");
}

async function tryDiskWrite(filePath: string, bytes: Buffer | string): Promise<boolean> {
  try {
    await mkdir(path.dirname(filePath), { recursive: true });
    await writeFile(filePath, bytes);
    return true;
  } catch {
    return false;
  }
}

export function objectKey(bucketName: string, objectName: string): string {
  return `${bucketName}/${objectName}`.replaceAll("\\", "/");
}

function diskPath(bucketName: string, objectName: string): string {
  const key = objectKey(bucketName, objectName);
  if (key.includes("..") || path.isAbsolute(objectName)) {
    throw new Error("Invalid object path");
  }
  return path.join(uploadDir(), key);
}

function generationFor(bytes: Buffer, mtimeMs: number): string {
  return createHash("sha256").update(bytes).update(String(Math.trunc(mtimeMs))).digest("hex").slice(0, 32);
}

async function ensureStoreTable(): Promise<void> {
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
}

async function readRow(key: string): Promise<StoredRow | null> {
  await ensureStoreTable();
  const result = await pool.query<StoredRow>(
    "SELECT object_key, content_type, size_bytes, generation, metadata, bytes FROM local_stored_objects WHERE object_key = $1",
    [key],
  );
  return result.rows[0] ?? null;
}

async function writeRow(key: string, bytes: Buffer, contentType: string | undefined, metadata: Record<string, string>, generation: string): Promise<void> {
  await ensureStoreTable();
  await pool.query(
    `INSERT INTO local_stored_objects (object_key, content_type, size_bytes, generation, metadata, bytes, updated_at)
     VALUES ($1, $2, $3, $4, $5::jsonb, $6, now())
     ON CONFLICT (object_key) DO UPDATE SET
       content_type = EXCLUDED.content_type,
       size_bytes = EXCLUDED.size_bytes,
       generation = EXCLUDED.generation,
       metadata = EXCLUDED.metadata,
       bytes = EXCLUDED.bytes,
       updated_at = now()`,
    [key, contentType ?? null, bytes.length, generation, JSON.stringify(metadata), bytes],
  );
}

async function restoreToDisk(bucketName: string, objectName: string, bytes: Buffer): Promise<void> {
  await tryDiskWrite(diskPath(bucketName, objectName), bytes);
}

function splitObjectKey(objectKeyValue: string): { bucketName: string; objectName: string } {
  const slash = objectKeyValue.indexOf("/");
  if (slash < 1 || objectKeyValue.includes("..") || objectKeyValue.startsWith("/") || objectKeyValue.includes("\\")) {
    throw new Error("Invalid object path");
  }
  return { bucketName: objectKeyValue.slice(0, slash), objectName: objectKeyValue.slice(slash + 1) };
}

export async function storeImportedObject(input: {
  objectKey: string;
  bytes: Buffer;
  contentType: string;
  generation: string;
}): Promise<void> {
  const { bucketName, objectName } = splitObjectKey(input.objectKey);
  await writeRow(input.objectKey, input.bytes, input.contentType, {}, input.generation);
  const filePath = diskPath(bucketName, objectName);
  await tryDiskWrite(filePath, input.bytes);
  await tryDiskWrite(`${filePath}.meta.json`, JSON.stringify({
    contentType: input.contentType,
    metadata: {},
    generation: input.generation,
  }));
}

export async function restoreStoredObjectsFromDatabase(): Promise<number> {
  await ensureStoreTable();
  try {
    await mkdir(uploadDir(), { recursive: true });
  } catch {
    // The database remains the source of truth when the cache directory cannot be created.
    return 0;
  }
  const result = await pool.query<{ object_key: string; bytes: Buffer }>(
    "SELECT object_key, bytes FROM local_stored_objects",
  );
  let restored = 0;
  for (const row of result.rows) {
    const filePath = path.join(uploadDir(), row.object_key);
    if (!existsSync(filePath) && await tryDiskWrite(filePath, row.bytes)) restored++;
  }
  return restored;
}

export class LocalFile {
  readonly bucket: { name: string };
  constructor(
    public readonly bucketName: string,
    public readonly name: string,
  ) {
    this.bucket = { name: bucketName };
  }

  private key(): string {
    return objectKey(this.bucketName, this.name);
  }

  async exists(): Promise<[boolean]> {
    if (existsSync(diskPath(this.bucketName, this.name))) return [true];
    return [Boolean(await readRow(this.key()))];
  }

  async save(bytes: Buffer | Uint8Array | string, options?: { contentType?: string; resumable?: boolean }): Promise<void> {
    const buffer = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
    const filePath = diskPath(this.bucketName, this.name);
    const existing = await this.getMetadata().catch(() => [{ metadata: {} as Record<string, string> }]);
    const metadata = existing[0]?.metadata ?? {};
    const generation = generationFor(buffer, Date.now());
    await writeRow(this.key(), buffer, options?.contentType, metadata, generation);
    if (await tryDiskWrite(filePath, buffer)) {
      await tryDiskWrite(`${filePath}.meta.json`, JSON.stringify({
        contentType: options?.contentType,
        metadata,
        generation,
      }));
    }
  }

  async download(): Promise<[Buffer]> {
    const filePath = diskPath(this.bucketName, this.name);
    if (existsSync(filePath)) return [await readFile(filePath)];
    const row = await readRow(this.key());
    if (!row) throw new Error("Object not found");
    await restoreToDisk(this.bucketName, this.name, row.bytes);
    return [row.bytes];
  }

  createReadStream(_options?: unknown): Readable {
    const filePath = diskPath(this.bucketName, this.name);
    if (existsSync(filePath)) return createReadStream(filePath);
    const stream = new Readable({ read() {} });
    void this.download()
      .then(([bytes]) => {
        stream.push(bytes);
        stream.push(null);
      })
      .catch((error) => stream.destroy(error instanceof Error ? error : new Error("Object not found")));
    return stream;
  }

  async delete(options?: { ignoreNotFound?: boolean }): Promise<void> {
    const filePath = diskPath(this.bucketName, this.name);
    await rm(filePath, { force: true });
    await rm(`${filePath}.meta.json`, { force: true });
    await ensureStoreTable();
    const result = await pool.query("DELETE FROM local_stored_objects WHERE object_key = $1", [this.key()]);
    if (!options?.ignoreNotFound && result.rowCount === 0 && !existsSync(filePath)) {
      // Disk was already gone; treat as deleted.
    }
  }

  async getMetadata(): Promise<[StoredMetadata]> {
    const filePath = diskPath(this.bucketName, this.name);
    const metaPath = `${filePath}.meta.json`;
    if (existsSync(filePath)) {
      const info = await stat(filePath);
      let sidecar: { contentType?: string; metadata?: Record<string, string>; generation?: string } = {};
      if (existsSync(metaPath)) {
        sidecar = JSON.parse(await readFile(metaPath, "utf8")) as typeof sidecar;
      }
      const bytes = await readFile(filePath);
      return [{
        contentType: sidecar.contentType || "application/octet-stream",
        size: info.size,
        generation: sidecar.generation || generationFor(bytes, info.mtimeMs),
        metadata: sidecar.metadata ?? {},
      }];
    }
    const row = await readRow(this.key());
    if (!row) throw new Error("Object not found");
    await restoreToDisk(this.bucketName, this.name, row.bytes);
    return [{
      contentType: row.content_type || "application/octet-stream",
      size: row.size_bytes,
      generation: row.generation,
      metadata: row.metadata ?? {},
    }];
  }

  async setMetadata(update: { metadata?: Record<string, string>; contentType?: string }): Promise<void> {
    const [current] = await this.getMetadata();
    const [bytes] = await this.download();
    const metadata = { ...(current.metadata ?? {}), ...(update.metadata ?? {}) };
    const filePath = diskPath(this.bucketName, this.name);
    const generation = current.generation || generationFor(bytes, Date.now());
    await tryDiskWrite(`${filePath}.meta.json`, JSON.stringify({
      contentType: update.contentType || current.contentType,
      metadata,
      generation,
    }));
    await writeRow(this.key(), bytes, update.contentType || current.contentType, metadata, generation);
  }
}

export const objectStorageClient = {
  bucket(bucketName: string) {
    return {
      name: bucketName,
      file(objectName: string, _options?: { generation?: string }) {
        return new LocalFile(bucketName, objectName);
      },
    };
  },
};

export function createDirectUploadUrl(bucketName: string, objectName: string, ttlSec: number): string {
  const token = randomUUID();
  pendingUploads.set(token, { bucketName, objectName, expiresAt: Date.now() + ttlSec * 1000 });
  return `/api/storage/direct/${token}`;
}

export function consumeDirectUpload(token: string): { bucketName: string; objectName: string } | null {
  const pending = pendingUploads.get(token);
  pendingUploads.delete(token);
  if (!pending || pending.expiresAt < Date.now()) {
    return null;
  }
  return pending;
}

export function lookupDirectUpload(token: string): { bucketName: string; objectName: string } | null {
  const pending = pendingUploads.get(token);
  if (!pending || pending.expiresAt < Date.now()) return null;
  return pending;
}
