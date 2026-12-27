import { createHash, randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { db, serviceFileScansTable, documentsTable, questionnaireEvidenceFilesTable } from "@workspace/db";
import { ObjectStorageService } from "./objectStorage";
import { checkCarePlanFile, parseCarePlan, MAX_CARE_PLAN_BYTES } from "./carePlanFiles";
import { sourceMalwareScanner } from "./sourceMalwareScanner";
class RejectedUploadError extends Error {}

export type ServiceUpload = {
  ref: string; path: string; name: string; mime: string; size: number;
};
const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
export const metadataHash = (file: ServiceUpload) =>
  digest([file.ref, file.path, file.name, file.mime, file.size]);

export async function lookupServiceUpload(ref: string): Promise<ServiceUpload | null> {
  const parsed = /^(document|assessment-file):([1-9]\d*)$/.exec(ref);
  if (!parsed || !Number.isSafeInteger(Number(parsed[2]))) return null;
  const id = Number(parsed[2]);
  if (parsed[1] === "document") {
    const [row] = await db.select().from(documentsTable).where(eq(documentsTable.id, id));
    return row ? { ref, path: row.objectPath, name: row.fileName,
      mime: row.contentType, size: row.fileSize } : null;
  }
  const [row] = await db.select().from(questionnaireEvidenceFilesTable)
    .where(eq(questionnaireEvidenceFilesTable.id, id));
  return row ? { ref, path: row.objectPath, name: row.fileName,
    mime: row.fileType, size: row.fileSize } : null;
}

export function supportedServiceFile(file: ServiceUpload): string | null {
  if (!file.size || file.size > MAX_CARE_PLAN_BYTES) return "File exceeds the supported 10 MB scan limit.";
  if (/\.txt$/i.test(file.name) && file.mime === "text/plain") return null;
  if (!/\.(pdf|docx)$/i.test(file.name)) return "Only PDF, DOCX and plain text files can be scanned for comparison.";
  if (/\.pdf$/i.test(file.name) && file.mime === "application/pdf") return null;
  if (/\.docx$/i.test(file.name) &&
    file.mime === "application/vnd.openxmlformats-officedocument.wordprocessingml.document") return null;
  return "File extension and MIME type do not match; re-upload a supported format.";
}
export async function serviceFileStatus(file: ServiceUpload, connection: Pick<typeof db, "select"> = db) {
  const reason = supportedServiceFile(file);
  if (reason) return { status: "unsupported", reason, text: null };
  const [scan] = await connection.select().from(serviceFileScansTable)
    .where(eq(serviceFileScansTable.ref, file.ref));
  if (!scan || scan.metadataHash !== metadataHash(file))
    return { status: "pending", reason: "Not verified clean for this file version. Scan before review.", text: null };
  if (scan.status !== "clean" || !scan.text)
    return { status: scan.status, reason: scan.error || `Scan ${scan.status}.`, text: null };
  // The object can be overwritten through an upload URL. A persisted scan is
  // eligible only while the object generation still matches the scanned one.
  try {
    const object = await new ObjectStorageService().getObjectEntityFile(file.path);
    const [info] = await object.getMetadata();
    if (!scan.objectGeneration || String(info.generation) !== scan.objectGeneration)
      return { status: "pending", reason: "Object changed since its clean scan. Scan again.", text: null };
  } catch {
    return { status: "error", reason: "Object could not be verified. Scan again.", text: null };
  }
  return { status: "clean", reason: "", text: scan.text };
}

export async function scanServiceFile(file: ServiceUpload) {
  const reason = supportedServiceFile(file);
  if (reason) throw new Error(reason);
  const token = randomUUID();
  const meta = metadataHash(file);
  const [previous] = await db.select().from(serviceFileScansTable)
    .where(eq(serviceFileScansTable.ref, file.ref));
  if (previous?.metadataHash === meta && previous.status === "rejected")
    throw new Error("Malware scanner rejected this file. Replace it with a safe upload; retry is blocked.");
  await db.insert(serviceFileScansTable).values({ ref: file.ref, metadataHash: meta })
    .onConflictDoNothing();
  const [claimed] = await db.update(serviceFileScansTable)
    .set({ metadataHash: meta, scanToken: token, scanStartedAt: new Date(), status: "pending",
      error: null, text: null, objectGeneration: null })
    .where(and(eq(serviceFileScansTable.ref, file.ref),
      sql`(${serviceFileScansTable.scanStartedAt} IS NULL OR ${serviceFileScansTable.scanStartedAt} < now() - interval '10 minutes')`))
    .returning({ ref: serviceFileScansTable.ref });
  if (!claimed) throw new Error("Another scan is in progress. Try again after it finishes.");
  try {
    const object = await new ObjectStorageService().getObjectEntityFile(file.path);
    const [before] = await object.getMetadata();
    const chunks: Buffer[] = [];
    let count = 0;
    const stream = object.createReadStream();
    const timer = setTimeout(() => stream.destroy(new Error("File read timed out")), 30_000);
    try {
      for await (const chunk of stream) {
        count += chunk.length;
        if (count > MAX_CARE_PLAN_BYTES) throw new Error("File exceeds the 10 MB scan limit.");
        chunks.push(Buffer.from(chunk));
      }
    } finally { clearTimeout(timer); stream.destroy(); }
    if (count !== file.size) throw new Error("Uploaded file size changed. Re-upload the file.");
    const bytes = Buffer.concat(chunks);
    if (!(file.mime === "text/plain" && /\.txt$/i.test(file.name)))
      checkCarePlanFile(file.name, file.mime, bytes);
    else if (!bytes.length || bytes.includes(0)) throw new Error("Invalid plain text file.");
    const verdict = await sourceMalwareScanner.scanSourceBytes(bytes);
    if (verdict === "rejected") throw new RejectedUploadError("Malware scanner rejected this upload; quarantine remains in force.");
    if (verdict !== "clean") throw new Error("Malware scan failed; file remains quarantined.");
    const text = file.mime === "text/plain" ? bytes.toString("utf8") :
      await parseCarePlan(file.name, file.mime, bytes);
    if (!text.trim()) throw new Error("No extractable text; file was not compared.");
    const [after] = await object.getMetadata();
    if (!before.generation || String(before.generation) !== String(after.generation))
      throw new Error("Object changed during scan. Scan again.");
    const current = await lookupServiceUpload(file.ref);
    if (!current || metadataHash(current) !== meta) throw new Error("Upload record changed during scan. Scan again.");
    await db.update(serviceFileScansTable).set({ status: "clean", text, error: null,
      objectGeneration: String(after.generation), bytes: count, scanToken: null, scanStartedAt: null })
      .where(and(eq(serviceFileScansTable.ref, file.ref), eq(serviceFileScansTable.scanToken, token)));
  } catch (error) {
    await db.update(serviceFileScansTable).set({ status: error instanceof RejectedUploadError ? "rejected" : "error", text: null,
      error: (error as Error).message.slice(0, 300), scanToken: null, scanStartedAt: null })
      .where(and(eq(serviceFileScansTable.ref, file.ref), eq(serviceFileScansTable.scanToken, token)));
    throw error;
  }
}