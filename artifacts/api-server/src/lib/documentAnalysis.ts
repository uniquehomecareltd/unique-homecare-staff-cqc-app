import { z } from "zod/v4";
import { openai, isOpenAiConfigured } from "@workspace/integrations-openai-ai-server";
import { ObjectNotFoundError } from "./objectStorage";

export const DOCUMENT_ANALYSIS_MODEL = "gpt-6.1-sol";
export const DOCUMENT_ANALYSIS_MAX_TOKENS = 8192;
export const DOCUMENT_ANALYSIS_TIMEOUT_MS = 90_000;
export const MAX_SINGLE_CHUNK_CHARS = 24_000;
export const CHUNK_TARGET_CHARS = 18_000;
export const MAX_ANALYSIS_CHUNKS = 6;

export type KloeMatch = {
  code: string;
  domain: string;
  relevance: string;
};

export type EvidenceSuggestion = {
  title: string;
  description: string;
  evidenceType: string;
  kloeCode: string;
};

export type ActionSuggestion = {
  title: string;
  description: string;
  priority: string;
  kloeCode: string;
};

export type DocumentAnalysis = {
  summary: string;
  kloeMatches: KloeMatch[];
  evidenceSuggestions: EvidenceSuggestion[];
  actionSuggestions: ActionSuggestion[];
};

export type DocumentAnalysisErrorCode =
  | "UNSUPPORTED_MODEL"
  | "AI_RATE_LIMITED"
  | "AI_TIMEOUT"
  | "AI_UNAVAILABLE"
  | "INVALID_AI_RESPONSE"
  | "EMPTY_TEXT"
  | "FILE_NOT_FOUND"
  | "EXTRACTION_FAILED"
  | "ANALYSIS_FAILED";

export type SafeDocumentError = {
  code: DocumentAnalysisErrorCode;
  message: string;
};

const SAFE_ERROR_MESSAGES: Record<DocumentAnalysisErrorCode, string> = {
  UNSUPPORTED_MODEL:
    "The AI analysis model was rejected by the service. Please try again after configuration is updated.",
  AI_RATE_LIMITED:
    "The AI analysis service is temporarily busy. Wait a moment and click Retry Analysis.",
  AI_TIMEOUT:
    "AI analysis timed out before finishing. Click Retry Analysis to try again.",
  AI_UNAVAILABLE:
    "The AI analysis service could not be reached. Please try again in a moment.",
  INVALID_AI_RESPONSE:
    "The AI returned an invalid analysis format instead of structured CQC findings. Click Retry Analysis to run it again.",
  EMPTY_TEXT:
    "No readable text could be extracted from this file. If it is a scanned PDF, upload a text-searchable PDF, DOCX, or TXT file.",
  FILE_NOT_FOUND:
    "The uploaded file could not be found in storage. Please upload the document again.",
  EXTRACTION_FAILED:
    "Text could not be read from this file. Check that it is an unencrypted PDF, DOCX, or TXT file and try again.",
  ANALYSIS_FAILED:
    "Document analysis could not be completed. Click Retry Analysis to try again.",
};

export class DocumentAnalysisError extends Error {
  readonly code: DocumentAnalysisErrorCode;
  readonly httpStatus?: number;

  constructor(code: DocumentAnalysisErrorCode, httpStatus?: number) {
    super(SAFE_ERROR_MESSAGES[code]);
    this.name = "DocumentAnalysisError";
    this.code = code;
    this.httpStatus = httpStatus;
  }
}

const KLOE_DOMAIN_BY_CODE: Record<string, string> = {
  S1: "Safe",
  S2: "Safe",
  S3: "Safe",
  S4: "Safe",
  S5: "Safe",
  E1: "Effective",
  E2: "Effective",
  E3: "Effective",
  E4: "Effective",
  E5: "Effective",
  C1: "Caring",
  C2: "Caring",
  C3: "Caring",
  R1: "Responsive",
  R2: "Responsive",
  R3: "Responsive",
  W1: "Well-led",
  W2: "Well-led",
  W3: "Well-led",
  W4: "Well-led",
};

const VALID_EVIDENCE_TYPES = new Map<string, string>([
  ["policy", "Policy"],
  ["procedure", "Procedure"],
  ["training record", "Training Record"],
  ["observation", "Observation"],
  ["survey", "Survey"],
  ["meeting minutes", "Meeting Minutes"],
  ["audit", "Audit"],
  ["other", "Other"],
]);

const VALID_PRIORITIES = new Map<string, "High" | "Medium" | "Low">([
  ["high", "High"],
  ["medium", "Medium"],
  ["low", "Low"],
]);

const rawKloeMatchSchema = z.object({
  code: z.string().trim().min(2).max(4),
  domain: z.string().trim().min(1).max(40).optional(),
  relevance: z.string().trim().min(3).max(600),
});

const rawEvidenceSuggestionSchema = z.object({
  title: z.string().trim().min(2).max(200),
  description: z.string().trim().min(3).max(1000),
  evidenceType: z.string().trim().min(1).max(60).optional(),
  kloeCode: z.string().trim().min(2).max(4),
});

const rawActionSuggestionSchema = z.object({
  title: z.string().trim().min(2).max(200),
  description: z.string().trim().min(3).max(1000),
  priority: z.string().trim().min(1).max(20).optional(),
  kloeCode: z.string().trim().min(2).max(4),
});

const rawDocumentAnalysisSchema = z.object({
  summary: z.string().trim().min(10).max(2000),
  kloeMatches: z.array(rawKloeMatchSchema),
  evidenceSuggestions: z.array(rawEvidenceSuggestionSchema),
  actionSuggestions: z.array(rawActionSuggestionSchema),
});

const analysisErrorEnvelopeSchema = z.object({
  analysisError: z.object({
    code: z.string().min(1),
    message: z.string().min(1),
  }),
});

export function serializeAnalysisError(error: SafeDocumentError): string {
  return JSON.stringify({
    analysisError: {
      code: error.code,
      message: error.message,
    },
  });
}

export function extractAnalysisError(analysisResult: string | null | undefined): SafeDocumentError | null {
  if (!analysisResult) return null;
  try {
    const parsed = JSON.parse(analysisResult) as unknown;
    const result = analysisErrorEnvelopeSchema.safeParse(parsed);
    if (!result.success) return null;
    const code = result.data.analysisError.code as DocumentAnalysisErrorCode;
    if (!(code in SAFE_ERROR_MESSAGES)) {
      return { code: "ANALYSIS_FAILED", message: SAFE_ERROR_MESSAGES.ANALYSIS_FAILED };
    }
    return {
      code,
      message: SAFE_ERROR_MESSAGES[code],
    };
  } catch {
    return null;
  }
}

export function classifyDocumentError(err: unknown, stage: "extract" | "analyse"): SafeDocumentError & { httpStatus?: number } {
  if (err instanceof DocumentAnalysisError) {
    return {
      code: err.code,
      message: SAFE_ERROR_MESSAGES[err.code],
      httpStatus: err.httpStatus,
    };
  }

  if (err instanceof ObjectNotFoundError) {
    return { code: "FILE_NOT_FOUND", message: SAFE_ERROR_MESSAGES.FILE_NOT_FOUND };
  }

  if (stage === "extract") {
    return { code: "EXTRACTION_FAILED", message: SAFE_ERROR_MESSAGES.EXTRACTION_FAILED };
  }

  const candidate = err as { status?: unknown; code?: unknown; name?: unknown; type?: unknown } | null;
  const status = typeof candidate?.status === "number" ? candidate.status : undefined;
  const rawCode = typeof candidate?.code === "string" ? candidate.code.toUpperCase() : "";
  const rawName = typeof candidate?.name === "string" ? candidate.name : "";

  if (rawCode === "UNSUPPORTED_MODEL" || rawCode === "MODEL_NOT_FOUND") {
    return { code: "UNSUPPORTED_MODEL", message: SAFE_ERROR_MESSAGES.UNSUPPORTED_MODEL, httpStatus: status };
  }
  if (status === 429 || rawCode.includes("RATE_LIMIT") || rawCode.includes("QUOTA")) {
    return { code: "AI_RATE_LIMITED", message: SAFE_ERROR_MESSAGES.AI_RATE_LIMITED, httpStatus: status };
  }
  if (
    status === 408 ||
    status === 504 ||
    rawName === "APIConnectionTimeoutError" ||
    rawName === "AbortError" ||
    rawCode === "ETIMEDOUT"
  ) {
    return { code: "AI_TIMEOUT", message: SAFE_ERROR_MESSAGES.AI_TIMEOUT, httpStatus: status };
  }
  if (
    (status !== undefined && status >= 500) ||
    rawName === "APIConnectionError" ||
    rawCode === "ECONNREFUSED" ||
    rawCode === "ENOTFOUND"
  ) {
    return { code: "AI_UNAVAILABLE", message: SAFE_ERROR_MESSAGES.AI_UNAVAILABLE, httpStatus: status };
  }

  return { code: "ANALYSIS_FAILED", message: SAFE_ERROR_MESSAGES.ANALYSIS_FAILED, httpStatus: status };
}

function normalizeKloeCode(rawCode: string): string | null {
  const code = rawCode.trim().toUpperCase();
  return code in KLOE_DOMAIN_BY_CODE ? code : null;
}

export function parseAndValidateDocumentAnalysis(rawContent: string): DocumentAnalysis {
  const cleaned = rawContent
    .trim()
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/```\s*$/i, "")
    .trim();

  if (!cleaned) {
    throw new DocumentAnalysisError("INVALID_AI_RESPONSE");
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(cleaned);
  } catch {
    throw new DocumentAnalysisError("INVALID_AI_RESPONSE");
  }

  const parsed = rawDocumentAnalysisSchema.safeParse(parsedJson);
  if (!parsed.success) {
    throw new DocumentAnalysisError("INVALID_AI_RESPONSE");
  }

  if (/^unable to parse ai analysis result/i.test(parsed.data.summary)) {
    throw new DocumentAnalysisError("INVALID_AI_RESPONSE");
  }

  const kloeMatches: KloeMatch[] = [];
  const seenKloeCodes = new Set<string>();
  for (const match of parsed.data.kloeMatches) {
    const code = normalizeKloeCode(match.code);
    if (!code) {
      throw new DocumentAnalysisError("INVALID_AI_RESPONSE");
    }
    if (seenKloeCodes.has(code)) continue;
    seenKloeCodes.add(code);
    kloeMatches.push({
      code,
      domain: KLOE_DOMAIN_BY_CODE[code],
      relevance: match.relevance,
    });
  }

  const evidenceSuggestions: EvidenceSuggestion[] = [];
  for (const item of parsed.data.evidenceSuggestions) {
    const kloeCode = normalizeKloeCode(item.kloeCode);
    if (!kloeCode) {
      throw new DocumentAnalysisError("INVALID_AI_RESPONSE");
    }
    const evidenceType =
      VALID_EVIDENCE_TYPES.get((item.evidenceType ?? "").toLowerCase()) ?? "Other";
    evidenceSuggestions.push({
      title: item.title,
      description: item.description,
      evidenceType,
      kloeCode,
    });
  }

  const actionSuggestions: ActionSuggestion[] = [];
  for (const item of parsed.data.actionSuggestions) {
    const kloeCode = normalizeKloeCode(item.kloeCode);
    if (!kloeCode) {
      throw new DocumentAnalysisError("INVALID_AI_RESPONSE");
    }
    const priority = VALID_PRIORITIES.get((item.priority ?? "").toLowerCase()) ?? "Medium";
    actionSuggestions.push({
      title: item.title,
      description: item.description,
      priority,
      kloeCode,
    });
  }

  return {
    summary: parsed.data.summary,
    kloeMatches,
    evidenceSuggestions: evidenceSuggestions.slice(0, 4),
    actionSuggestions: actionSuggestions.slice(0, 2),
  };
}

export function splitTextIntoChunks(
  rawText: string,
  targetChunkChars = CHUNK_TARGET_CHARS,
  maxChunks = MAX_ANALYSIS_CHUNKS,
): { chunks: string[]; truncated: boolean } {
  const normalized = rawText.replace(/\r\n/g, "\n").trim();
  if (!normalized) {
    return { chunks: [], truncated: false };
  }

  if (normalized.length <= MAX_SINGLE_CHUNK_CHARS && targetChunkChars === CHUNK_TARGET_CHARS) {
    return { chunks: [normalized], truncated: false };
  }

  if (normalized.length <= targetChunkChars) {
    return { chunks: [normalized], truncated: false };
  }

  const chunks: string[] = [];
  let cursor = 0;

  while (cursor < normalized.length && chunks.length < maxChunks) {
    const remaining = normalized.length - cursor;
    if (remaining <= targetChunkChars) {
      chunks.push(normalized.slice(cursor).trim());
      cursor = normalized.length;
      break;
    }

    const windowEnd = cursor + targetChunkChars;
    const paragraphBreak = normalized.lastIndexOf("\n\n", windowEnd);
    const lineBreak = normalized.lastIndexOf("\n", windowEnd);
    const spaceBreak = normalized.lastIndexOf(" ", windowEnd);

    let splitAt = windowEnd;
    const minBreak = cursor + Math.floor(targetChunkChars * 0.6);
    if (paragraphBreak >= minBreak) {
      splitAt = paragraphBreak;
    } else if (lineBreak >= minBreak) {
      splitAt = lineBreak;
    } else if (spaceBreak >= minBreak) {
      splitAt = spaceBreak;
    }

    const slice = normalized.slice(cursor, splitAt).trim();
    if (slice) chunks.push(slice);
    cursor = splitAt;
    while (cursor < normalized.length && /\s/.test(normalized[cursor])) {
      cursor += 1;
    }
  }

  return {
    chunks,
    truncated: cursor < normalized.length,
  };
}

export function mergeChunkAnalyses(
  analyses: DocumentAnalysis[],
  truncated: boolean,
): DocumentAnalysis {
  if (analyses.length === 0) {
    throw new DocumentAnalysisError("INVALID_AI_RESPONSE");
  }
  if (analyses.length === 1 && !truncated) {
    return analyses[0];
  }

  const summaryParts: string[] = [];
  for (const item of analyses) {
    if (!summaryParts.includes(item.summary)) {
      summaryParts.push(item.summary);
    }
  }
  let summary = summaryParts.slice(0, 3).join(" ");
  if (summary.length > 1600) {
    summary = `${summary.slice(0, 1597).trimEnd()}...`;
  }
  if (truncated) {
    summary = `${summary} (Analysed across the first ${analyses.length} document sections.)`;
  }

  const kloeMap = new Map<string, KloeMatch>();
  for (const item of analyses) {
    for (const match of item.kloeMatches) {
      const existing = kloeMap.get(match.code);
      if (!existing) {
        kloeMap.set(match.code, { ...match });
      } else if (!existing.relevance.includes(match.relevance) && existing.relevance.length < 400) {
        existing.relevance = `${existing.relevance} ${match.relevance}`.slice(0, 600);
      }
    }
  }

  const evidenceMap = new Map<string, EvidenceSuggestion>();
  for (const item of analyses) {
    for (const suggestion of item.evidenceSuggestions) {
      const key = `${suggestion.kloeCode}:${suggestion.title.toLowerCase()}`;
      if (!evidenceMap.has(key)) {
        evidenceMap.set(key, suggestion);
      }
    }
  }

  const priorityRank: Record<string, number> = { High: 0, Medium: 1, Low: 2 };
  const actionMap = new Map<string, ActionSuggestion>();
  for (const item of analyses) {
    for (const suggestion of item.actionSuggestions) {
      const key = `${suggestion.kloeCode}:${suggestion.title.toLowerCase()}`;
      if (!actionMap.has(key)) {
        actionMap.set(key, suggestion);
      }
    }
  }

  const actionSuggestions = Array.from(actionMap.values())
    .sort((a, b) => (priorityRank[a.priority] ?? 1) - (priorityRank[b.priority] ?? 1))
    .slice(0, 2);

  return {
    summary,
    kloeMatches: Array.from(kloeMap.values()),
    evidenceSuggestions: Array.from(evidenceMap.values()).slice(0, 4),
    actionSuggestions,
  };
}

function buildAnalysisPrompt(
  chunkText: string,
  fileName: string,
  chunkIndex: number,
  totalChunks: number,
): string {
  const sectionLine =
    totalChunks > 1
      ? `Section: ${chunkIndex + 1} of ${totalChunks}`
      : "Section: Complete document";

  return `You are a CQC compliance expert for a homecare provider. Analyse the following document and extract CQC compliance-relevant information.

Document: "${fileName}"
${sectionLine}
Content:
${chunkText}

Return a JSON object with this exact structure:
{
  "summary": "Brief 2-3 sentence summary of what this document is and its compliance relevance",
  "kloeMatches": [
    {
      "code": "S1",
      "domain": "Safe",
      "relevance": "Why this document is relevant to this KLOE"
    }
  ],
  "evidenceSuggestions": [
    {
      "title": "Suggested evidence record title",
      "description": "What this evidence demonstrates",
      "evidenceType": "Policy|Procedure|Training Record|Observation|Survey|Meeting Minutes|Audit|Other",
      "kloeCode": "S1"
    }
  ],
  "actionSuggestions": [
    {
      "title": "Suggested action title",
      "description": "What needs to be done and why",
      "priority": "High|Medium|Low",
      "kloeCode": "S1"
    }
  ]
}

CQC Key Lines of Enquiry codes:
Safe: S1 (safeguarding), S2 (risk assessment), S3 (staffing), S4 (medicines), S5 (infection control)
Effective: E1 (outcomes), E2 (staff skills), E3 (coordination), E4 (nutrition), E5 (health needs)
Caring: C1 (compassion/dignity), C2 (involvement/decisions), C3 (privacy/dignity)
Responsive: R1 (personalised care), R2 (complaints), R3 (accessibility)
Well-led: W1 (vision/culture), W2 (governance), W3 (engagement), W4 (continuous improvement)

Only include KLOEs that are genuinely relevant and use only the exact codes above. Suggest up to 4 evidence records and up to 2 actions. Return ONLY valid JSON, no markdown or extra text.`;
}

export type CompletionRunner = (prompt: string) => Promise<string>;

async function defaultCompletionRunner(prompt: string): Promise<string> {
  const response = await openai.chat.completions.create(
    {
      model: DOCUMENT_ANALYSIS_MODEL,
      max_completion_tokens: DOCUMENT_ANALYSIS_MAX_TOKENS,
      response_format: { type: "json_object" },
      messages: [{ role: "user", content: prompt }],
    },
    {
      timeout: DOCUMENT_ANALYSIS_TIMEOUT_MS,
      maxRetries: 1,
    },
  );
  return response.choices[0]?.message?.content ?? "";
}

export async function analyseDocumentText(
  text: string,
  fileName: string,
  runCompletion: CompletionRunner = defaultCompletionRunner,
): Promise<DocumentAnalysis> {
  const trimmed = text.trim();
  if (!trimmed) {
    throw new DocumentAnalysisError("EMPTY_TEXT");
  }

  if (!isOpenAiConfigured() && runCompletion === defaultCompletionRunner) {
    return {
      summary: `AI analysis is not configured, so ${fileName} was stored with extracted text only.`,
      kloeMatches: [],
      evidenceSuggestions: [],
      actionSuggestions: [],
    };
  }

  const { chunks, truncated } = splitTextIntoChunks(trimmed);
  const chunkAnalyses: DocumentAnalysis[] = [];

  for (let index = 0; index < chunks.length; index += 1) {
    const prompt = buildAnalysisPrompt(chunks[index], fileName, index, chunks.length);
    const rawContent = await runCompletion(prompt);
    chunkAnalyses.push(parseAndValidateDocumentAnalysis(rawContent));
  }

  return mergeChunkAnalyses(chunkAnalyses, truncated);
}
