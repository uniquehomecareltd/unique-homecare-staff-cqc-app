export async function sendResendEmail(input: {
  path?: string;
  headers?: Record<string, string>;
  body: string;
}): Promise<Response> {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  if (!apiKey) {
    return new Response(JSON.stringify({
      name: "not_configured",
      message: "Email is not configured. Add RESEND_API_KEY to enable sending.",
    }), { status: 503, headers: { "Content-Type": "application/json" } });
  }

  return fetch(`https://api.resend.com${input.path ?? "/emails"}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      ...(input.headers ?? {}),
    },
    body: input.body,
  });
}
