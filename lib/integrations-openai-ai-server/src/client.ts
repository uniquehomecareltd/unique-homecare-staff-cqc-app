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
