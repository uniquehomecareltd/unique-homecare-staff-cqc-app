import { randomUUID } from "node:crypto";
import { clientSourceCleanupTable, db } from "@workspace/db";
import { eq, inArray, sql } from "drizzle-orm";
import { objectStorageClient, ObjectStorageService } from "./objectStorage";
import { logger } from "./logger";

const storage = new ObjectStorageService();
export const MAX_SOURCE_BYTES = 10 * 1024 * 1024;
export const SOURCE_MIME = "application/pdf";

export function validateSourcePdf(name: string, mime: string, bytes: Buffer): void {
  if (!name || name.length > 255 || /[\/\\\r\n\x00-\x1f]/.test(name) || !/\.pdf$/i.test(name)) {
    throw new Error("Only PDF files with valid filenames are supported.");
  }
  if (mime !== SOURCE_MIME) throw new Error("Only application/pdf files are supported.");
  if (!bytes.length || bytes.length > MAX_SOURCE_BYTES) throw new Error("PDF must be between 1 byte and 10 MB.");
  if (bytes.subarray(0, 5).toString("ascii") !== "%PDF-") throw new Error("Invalid PDF file signature.");
}

export function newSourceKey(): string { return randomUUID(); }
export function sourceFile(key: string) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(key)) throw new Error("Invalid source key");
  const dir = storage.getPrivateObjectDir().replace(/^\/|\/$/g, "");
  const slash = dir.indexOf("/");
  if (slash < 1) throw new Error("Invalid private storage configuration");
  return objectStorageClient.bucket(dir.slice(0, slash)).file(`${dir.slice(slash + 1)}/client-source-documents/${key}`);
}
export async function saveSource(key: string, bytes: Buffer) {
  await sourceFile(key).save(bytes, { resumable: false, contentType: SOURCE_MIME });
}
export async function removeSource(key: string) {
  await sourceFile(key).delete({ ignoreNotFound: true });
}

// The queue contains UUID object keys only, never paths or client metadata.
// Claim each key with a row lock so concurrent requests/workers cannot race a
// removal; deleting a missing object is idempotent after a crash.
export async function retrySourceCleanup(keys?: string[]): Promise<void> {
  if (keys?.length === 0) return;
  const pending = await db.select({ key: clientSourceCleanupTable.objectKey }).from(clientSourceCleanupTable)
    .where(keys ? inArray(clientSourceCleanupTable.objectKey, keys) : undefined)
    .orderBy(clientSourceCleanupTable.enqueuedAt).limit(100);
  for (const { key } of pending) {
    await db.transaction(async (tx) => {
      const [queued] = await tx.select({ key: clientSourceCleanupTable.objectKey }).from(clientSourceCleanupTable)
        .where(eq(clientSourceCleanupTable.objectKey, key)).for("update", { skipLocked: true });
      if (!queued) return;
      try {
        await removeSource(key);
        await tx.delete(clientSourceCleanupTable).where(eq(clientSourceCleanupTable.objectKey, key));
      } catch (err) {
        logger.error({ err, key }, "Private source original removal failed; queued for retry");
        await tx.update(clientSourceCleanupTable).set({
          attempts: sql`${clientSourceCleanupTable.attempts} + 1`,
          lastAttemptAt: new Date(),
        }).where(eq(clientSourceCleanupTable.objectKey, key));
      }
    });
  }
}