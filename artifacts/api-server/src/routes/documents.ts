import { Router, type IRouter } from "express";
import { and, eq, ne, sql } from "drizzle-orm";
import {
  db,
  documentsTable,
  auditsTable,
  auditFindingsTable,
  serviceFileScansTable,
} from "@workspace/db";
import {
  CreateDocumentBody,
  GetDocumentParams,
  DeleteDocumentParams,
  AnalyseDocumentParams,
  RemoveDuplicateErrorDocumentParams,
} from "@workspace/api-zod";
import { ObjectStorageService, ObjectNotFoundError, isPersonnelObjectPath } from "../lib/objectStorage";
import { managerOnly } from "../middlewares/managerOnly";
import { logger } from "../lib/logger";
import { Readable } from "node:stream";
import {
  analyseDocumentText,
  classifyDocumentError,
  DocumentAnalysisError,
  extractAnalysisError,
  serializeAnalysisError,
  type DocumentAnalysis,
} from "../lib/documentAnalysis";

const router: IRouter = Router();
const defaultStorage = new ObjectStorageService();

export type ObjectStorageReader = Pick<ObjectStorageService, "getObjectEntityFile">;

export const documentRouteDeps: {
  storage: ObjectStorageReader;
  analyse: (text: string, fileName: string) => Promise<DocumentAnalysis>;
} = {
  storage: defaultStorage,
  analyse: (text, fileName) => analyseDocumentText(text, fileName),
};

/** Thrown when a user uploads a legacy .doc file that cannot be parsed. */
class LegacyWordFormatError extends Error {
  constructor(fileName: string) {
    super(
      `"${fileName}" is a legacy .doc file. Please save it as .docx or export it as PDF, then upload again.`,
    );
    this.name = "LegacyWordFormatError";
  }
}

// Polyfill browser globals required by pdfjs-dist v5 (used by pdf-parse v2)
const g = globalThis as Record<string, unknown>;
if (!g.DOMMatrix) g.DOMMatrix = class DOMMatrix { a=1;b=0;c=0;d=1;e=0;f=0; };
if (!g.ImageData) g.ImageData = class ImageData {};
if (!g.Path2D) g.Path2D = class Path2D {};

async function parsePdf(buffer: Buffer): Promise<string> {
  const { PDFParse } = await import("pdf-parse");
  const parser = new PDFParse({ data: buffer });
  const result = await parser.getText();
  return result.text;
}

/** MIME types that identify a legacy binary .doc file. */
const LEGACY_DOC_TYPES = new Set([
  "application/msword",
  "application/doc",
  "application/x-doc",
]);

export async function extractText(
  objectPath: string,
  contentType: string,
  objectStorage: ObjectStorageReader = documentRouteDeps.storage,
  fileName = "",
): Promise<string> {
  if (isPersonnelObjectPath(objectPath)) {
    throw new Error("Personnel originals cannot be extracted by general document processing.");
  }
  // Legacy .doc binary format — Mammoth cannot parse these reliably.
  if (LEGACY_DOC_TYPES.has(contentType)) {
    throw new LegacyWordFormatError(fileName);
  }

  const file = await objectStorage.getObjectEntityFile(objectPath);
  const [buffer] = await file.download();

  if (contentType === "application/pdf" || contentType.includes("pdf")) {
    return parsePdf(buffer);
  }

  if (
    contentType === "application/vnd.openxmlformats-officedocument.wordprocessingml.document" ||
    contentType.includes("word") ||
    contentType.includes("docx")
  ) {
    const mammoth = await import("mammoth");
    const result = await mammoth.extractRawText({ buffer });
    return result.value;
  }

  if (contentType.startsWith("text/")) {
    return buffer.toString("utf-8");
  }

  return buffer.toString("utf-8");
}

type DocumentToProcess = Pick<typeof documentsTable.$inferSelect, "id" | "objectPath" | "contentType" | "fileName">;
type DocumentUpdate = Partial<Pick<typeof documentsTable.$inferSelect, "extractedText" | "analysisResult" | "status">>;
type DocumentProcessingDependencies = {
  objectStorage?: ObjectStorageReader;
  update: (values: DocumentUpdate) => Promise<void>;
  analyse: (text: string, fileName: string) => Promise<DocumentAnalysis>;
};

export async function processDocument(
  doc: DocumentToProcess,
  dependencies: DocumentProcessingDependencies,
): Promise<string | undefined> {
  let stage: "extract" | "analyse" = "extract";
  try {
    const text = await extractText(doc.objectPath, doc.contentType, dependencies.objectStorage, doc.fileName);
    if (!text.trim()) {
      throw new DocumentAnalysisError("EMPTY_TEXT");
    }
    await dependencies.update({ extractedText: text, status: "analysing", analysisResult: null });

    stage = "analyse";
    const analysis = await dependencies.analyse(text, doc.fileName);
    await dependencies.update({
      analysisResult: JSON.stringify(analysis),
      status: "done",
    });
    return text;
  } catch (err) {
    if (err instanceof LegacyWordFormatError) {
      await dependencies.update({
        status: "unsupported",
        analysisResult: JSON.stringify({ legacyFormat: true, message: err.message }),
      });
    } else {
      const safeError = classifyDocumentError(err, stage);
      logger.warn(
        {
          documentId: doc.id,
          stage,
          errorCode: safeError.code,
          httpStatus: safeError.httpStatus,
        },
        "Document processing failed",
      );
      await dependencies.update({
        status: "error",
        analysisResult: serializeAnalysisError(safeError),
      });
    }
    return undefined;
  }
}

function formatDoc(doc: typeof documentsTable.$inferSelect) {
  const safeError = doc.status === "error" ? extractAnalysisError(doc.analysisResult) : null;
  return {
    ...doc,
    errorCode: safeError?.code ?? null,
    errorMessage: safeError?.message ?? null,
    createdAt: doc.createdAt.toISOString(),
    updatedAt: doc.updatedAt.toISOString(),
  };
}

async function hasDocumentReferences(
  tx: Pick<typeof db, "select">,
  documentId: number,
): Promise<boolean> {
  const [auditRef] = await tx
    .select({ id: auditsTable.id })
    .from(auditsTable)
    .where(eq(auditsTable.reportDocumentId, documentId))
    .limit(1);
  if (auditRef) return true;

  const [findingRef] = await tx
    .select({ id: auditFindingsTable.id })
    .from(auditFindingsTable)
    .where(eq(auditFindingsTable.documentId, documentId))
    .limit(1);
  return Boolean(findingRef);
}

router.get("/documents", async (_req, res): Promise<void> => {
  const rows = await db.select().from(documentsTable).orderBy(documentsTable.createdAt);
  res.json(rows.map(formatDoc));
});

router.post("/documents", managerOnly, async (req, res): Promise<void> => {
  const parsed = CreateDocumentBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }

  if (isPersonnelObjectPath(parsed.data.objectPath)) {
    res.status(403).json({ error: "Personnel originals cannot be added to general documents or AI analysis." });
    return;
  }
  const [doc] = await db
    .insert(documentsTable)
    .values({ ...parsed.data, status: "extracting" })
    .returning();

  res.status(201).json(formatDoc(doc));

  // Run analysis async (fire-and-forget after response)
  void processDocument(doc, {
    objectStorage: documentRouteDeps.storage,
    update: async (values) => {
      await db.update(documentsTable).set(values).where(eq(documentsTable.id, doc.id));
    },
    analyse: (text, fileName) => documentRouteDeps.analyse(text, fileName),
  });
});

router.get("/documents/:id/file", async (req, res): Promise<void> => {
  const raw = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const params = GetDocumentParams.safeParse({ id: raw });
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }

  const [doc] = await db.select().from(documentsTable).where(eq(documentsTable.id, params.data.id));
  if (!doc) {
    res.status(404).json({ error: "Document not found" });
    return;
  }
  if (isPersonnelObjectPath(doc.objectPath)) {
    res.status(404).json({ error: "Document not found" });
    return;
  }

  try {
    const objectFile = await documentRouteDeps.storage.getObjectEntityFile(doc.objectPath);
    const response = await new ObjectStorageService().downloadObject(objectFile);
    res.status(response.status);
    response.headers.forEach((value, key) => res.setHeader(key, value));
    res.setHeader("Content-Disposition", `inline; filename="${doc.fileName.replaceAll('"', "")}"`);
    if (response.body) {
      const nodeStream = Readable.fromWeb(response.body as ReadableStream<Uint8Array>);
      nodeStream.pipe(res);
    } else {
      res.end();
    }
  } catch (error) {
    if (error instanceof ObjectNotFoundError) {
      res.status(404).json({ error: "Document file not found" });
      return;
    }
    logger.error({ err: error, documentId: doc.id }, "Failed to read document file");
    res.status(500).json({ error: "Failed to read document file" });
  }
});

router.get("/documents/:id", async (req, res): Promise<void> => {
  const raw = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const params = GetDocumentParams.safeParse({ id: raw });
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }

  const [doc] = await db.select().from(documentsTable).where(eq(documentsTable.id, params.data.id));
  if (!doc) {
    res.status(404).json({ error: "Document not found" });
    return;
  }

  res.json(formatDoc(doc));
});

router.delete("/documents/:id/duplicate-error", managerOnly, async (req, res): Promise<void> => {
  const raw = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const params = RemoveDuplicateErrorDocumentParams.safeParse({ id: raw });
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }

  const outcome = await db.transaction(async (tx) => {
    const [doc] = await tx
      .select()
      .from(documentsTable)
      .where(eq(documentsTable.id, params.data.id))
      .for("update");

    if (!doc) return { status: 404 as const, error: "Document not found." };
    if (isPersonnelObjectPath(doc.objectPath)) {
      return { status: 403 as const, error: "Personnel originals cannot be removed here." };
    }
    if (doc.status !== "error") {
      return {
        status: 409 as const,
        error: "Only failed documents in error status can be removed with this action.",
      };
    }

    if (await hasDocumentReferences(tx, doc.id)) {
      return {
        status: 409 as const,
        error: "This document is linked to an audit or finding and cannot be removed.",
      };
    }

    const normalizedName = doc.fileName.trim().toLowerCase();
    const [otherCopy] = await tx
      .select({ id: documentsTable.id })
      .from(documentsTable)
      .where(
        and(
          ne(documentsTable.id, doc.id),
          sql`lower(btrim(${documentsTable.fileName})) = ${normalizedName}`,
        ),
      )
      .limit(1)
      .for("update");

    if (!otherCopy) {
      return {
        status: 409 as const,
        error: "This is the only copy of this document. Retry analysis instead of removing it.",
      };
    }

    await tx
      .delete(serviceFileScansTable)
      .where(eq(serviceFileScansTable.ref, `document:${doc.id}`));
    await tx.delete(documentsTable).where(eq(documentsTable.id, doc.id));
    return { status: 204 as const };
  });

  if (outcome.status === 204) {
    res.sendStatus(204);
    return;
  }
  res.status(outcome.status).json({ error: outcome.error });
});

router.delete("/documents/:id", managerOnly, async (req, res): Promise<void> => {
  const raw = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const params = DeleteDocumentParams.safeParse({ id: raw });
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }

  const outcome = await db.transaction(async (tx) => {
    const [doc] = await tx
      .select()
      .from(documentsTable)
      .where(eq(documentsTable.id, params.data.id))
      .for("update");

    if (!doc) return { status: 404 as const, error: "Document not found" };

    if (await hasDocumentReferences(tx, doc.id)) {
      return {
        status: 409 as const,
        error: "This document is linked to an audit or finding and cannot be deleted.",
      };
    }

    await tx
      .delete(serviceFileScansTable)
      .where(eq(serviceFileScansTable.ref, `document:${doc.id}`));
    await tx.delete(documentsTable).where(eq(documentsTable.id, doc.id));
    return { status: 204 as const };
  });

  if (outcome.status === 204) {
    res.sendStatus(204);
    return;
  }
  res.status(outcome.status).json({ error: outcome.error });
});

router.post("/documents/:id/analyse", managerOnly, async (req, res): Promise<void> => {
  const raw = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const params = AnalyseDocumentParams.safeParse({ id: raw });
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }

  const [doc] = await db.select().from(documentsTable).where(eq(documentsTable.id, params.data.id));
  if (!doc) {
    res.status(404).json({ error: "Document not found" });
    return;
  }

  if (isPersonnelObjectPath(doc.objectPath)) {
    res.status(403).json({ error: "Personnel originals cannot be analysed here." });
    return;
  }
  // Legacy .doc files cannot be analysed — return the unsupported status immediately.
  if (LEGACY_DOC_TYPES.has(doc.contentType)) {
    const message = new LegacyWordFormatError(doc.fileName).message;
    const [updated] = await db
      .update(documentsTable)
      .set({
        status: "unsupported",
        analysisResult: JSON.stringify({ legacyFormat: true, message }),
      })
      .where(eq(documentsTable.id, doc.id))
      .returning();
    res.json(formatDoc(updated));
    return;
  }

  await db
    .update(documentsTable)
    .set({ status: "analysing", analysisResult: null })
    .where(eq(documentsTable.id, doc.id));

  let stage: "extract" | "analyse" = "extract";
  try {
    const savedText = doc.extractedText && doc.extractedText.trim().length > 0 ? doc.extractedText : null;
    const text =
      savedText ??
      (await extractText(doc.objectPath, doc.contentType, documentRouteDeps.storage, doc.fileName));
    if (!text.trim()) {
      throw new DocumentAnalysisError("EMPTY_TEXT");
    }
    if (!savedText) {
      await db.update(documentsTable).set({ extractedText: text }).where(eq(documentsTable.id, doc.id));
    }

    stage = "analyse";
    const analysis = await documentRouteDeps.analyse(text, doc.fileName);
    const [updated] = await db
      .update(documentsTable)
      .set({
        analysisResult: JSON.stringify(analysis),
        status: "done",
      })
      .where(eq(documentsTable.id, doc.id))
      .returning();

    res.json(formatDoc(updated));
  } catch (err) {
    const safeError = classifyDocumentError(err, stage);
    logger.warn(
      {
        documentId: doc.id,
        stage,
        errorCode: safeError.code,
        httpStatus: safeError.httpStatus,
      },
      "Document retry analysis failed",
    );
    const [updated] = await db
      .update(documentsTable)
      .set({
        status: "error",
        analysisResult: serializeAnalysisError(safeError),
      })
      .where(eq(documentsTable.id, doc.id))
      .returning();
    res.json(formatDoc(updated));
  }
});

export default router;
