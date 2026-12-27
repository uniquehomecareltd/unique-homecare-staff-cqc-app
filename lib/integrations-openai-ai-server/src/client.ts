import OpenAI from "openai";

function resolveApiKey(): string {
  return (
    process.env.AI_INTEGRATIONS_OPENAI_API_KEY?.trim() ||
    process.env.OPENAI_API_KEY?.trim() ||
    ""
  );
}

function resolveBaseUrl(): string {
  return (
    process.env.AI_INTEGRATIONS_OPENAI_BASE_URL?.trim() ||
    process.env.OPENAI_BASE_URL?.trim() ||
    "https://api.openai.com/v1"
  );
}

export function isOpenAiConfigured(): boolean {
  return resolveApiKey().length > 0;
}

export const openai = new OpenAI({
  apiKey: resolveApiKey() || "missing-openai-key",
  baseURL: resolveBaseUrl(),
});

const createCompletion = openai.chat.completions.create.bind(openai.chat.completions);
openai.chat.completions.create = ((...args: Parameters<typeof createCompletion>) => {
  if (!isOpenAiConfigured()) {
    const error = new Error("AI_DISABLED") as Error & { code: string; status: number };
    error.code = "AI_DISABLED";
    error.status = 503;
    return Promise.reject(error);
  }
  return createCompletion(...args);
}) as typeof openai.chat.completions.create;
