import { randomUUID } from "node:crypto";
import { objectStorageClient, ObjectStorageService } from "./objectStorage";

const storage = new ObjectStorageService();
export const MAX_CARE_PLAN_BYTES = 10 * 1024 * 1024;
const types = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
} as const;

export class CarePlanFileError extends Error {}
export function planDraftPasses(text: string, question: string): string[] {
  const chars = Array.from(text);
  const passes: string[] = [];
  let start = 0;
  while (start < chars.length) {
    let end = Math.min(start + 20_000, chars.length);
    while (end > start && JSON.stringify({ text: chars.slice(start, end).join(""), question }).length > 24_000)
      end = start + Math.floor((end - start) / 2);
    if (end === start || passes.length === 64)
      throw new CarePlanFileError("The complete plan exceeds the supported safe drafting budget. Nothing was sent to AI; request a supported complete review.");
    passes.push(chars.slice(start, end).join(""));
    start = end;
  }
  return passes;
}

export function checkCarePlanFile(name: string, mime: string, bytes: Buffer) {
  if (!bytes.length || bytes.length > MAX_CARE_PLAN_BYTES) throw new CarePlanFileError("Plan must be between 1 byte and 10 MB.");
  if (/\.doc$/i.test(name)) throw new CarePlanFileError("Legacy .doc is not supported. Convert to .docx or PDF and upload again.");
  const ext = /\.([^.]+)$/.exec(name)?.[1]?.toLowerCase();
  if (ext !== "pdf" && ext !== "docx") throw new CarePlanFileError("Only PDF and .docx files are supported. Convert legacy .doc to .docx or PDF.");
  if (mime !== types[ext]) throw new CarePlanFileError("File MIME type does not match the extension.");
  if (ext === "pdf" && bytes.subarray(0, 5).toString("ascii") !== "%PDF-") throw new CarePlanFileError("Invalid PDF file signature.");
  if (ext === "docx" && !(bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04)) throw new CarePlanFileError("Invalid .docx file signature.");
  return { contentType: types[ext] };
}

export async function parseCarePlan(name: string, mime: string, bytes: Buffer) {
  checkCarePlanFile(name, mime, bytes);
  try {
    let text: string;
    if (mime === types.pdf) {
      // pdf-parse v2 public PDFParse API; memory only, no temp path or global document cache.
      const g = globalThis as Record<string, unknown>;
      if (!g.DOMMatrix) g.DOMMatrix = class DOMMatrix { a=1;b=0;c=0;d=1;e=0;f=0; };
      if (!g.ImageData) g.ImageData = class ImageData {};
      if (!g.Path2D) g.Path2D = class Path2D {};
      const { PDFParse } = await import("pdf-parse");
      const parser = new PDFParse({ data: bytes });
      try { text = (await parser.getText()).text; }
      finally { await parser.destroy(); }
    } else {
      const mammoth = await import("mammoth");
      text = (await mammoth.extractRawText({ buffer: bytes })).value;
    }
    if (!text?.trim()) throw new CarePlanFileError("No extractable text found. Upload a text-based PDF or .docx (scan-only PDFs need OCR first).");
    return text;
  } catch (error) {
    if (error instanceof CarePlanFileError) throw error;
    throw new CarePlanFileError("Could not parse this plan. Check the file is a valid, text-based PDF or .docx.");
  }
}

function fileFor(key: string) {
  // Keys only come from our generated UUIDs and DB rows, never user-supplied paths.
  if (!/^[0-9a-f-]{36}$/.test(key)) throw new Error("Invalid plan key");
  const dir = storage.getPrivateObjectDir().replace(/^\/|\/$/g, "");
  const slash = dir.indexOf("/");
  if (slash < 1) throw new Error("Invalid private storage configuration");
  return objectStorageClient.bucket(dir.slice(0, slash)).file(`${dir.slice(slash + 1)}/care-plans/${key}`);
}

export function newPlanKey() { return randomUUID(); }
export function planFile(key: string) { return fileFor(key); }
export async function savePlan(key: string, bytes: Buffer, mime: string) {
  await fileFor(key).save(bytes, { resumable: false, contentType: mime });
}
export async function removePlan(key: string) {
  await fileFor(key).delete({ ignoreNotFound: true });
}