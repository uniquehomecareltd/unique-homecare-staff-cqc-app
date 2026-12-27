import { createHash, createHmac } from "node:crypto";
import { PortalError } from "./portalAccess";
import { sendResendEmail } from "./resendMail";
const DEFAULT_FROM = "Unique Homecare <onboarding@resend.dev>";
export const ORGANISATION = "Unique Homecare";
export const LINK_PLACEHOLDER = "{{private_link}}";
export const PREVIEW_LINK_TEXT = "[Private link created when you send]";
const PROVIDER_TIMEOUT_MS = 20_000;

export type DeliveryMode = "live" | "test_recipients_only";
export type ProviderOutcome = {
  status: "sent" | "rejected" | "retry_needed";
  providerStatus: number | null;
  providerMessageId: string | null;
  detail: string;
};

/** Only the published deployment may email real people; development is limited to Resend's synthetic test inboxes. */
export function deliveryMode(): DeliveryMode {
  if (process.env.REPLIT_DEPLOYMENT === "1") return "live";
  if (process.env.NODE_ENV === "production" && process.env.RESEND_API_KEY?.trim()) return "live";
  return "test_recipients_only";
}
export function recipientAllowed(email: string, mode = deliveryMode()) {
  return mode === "live" || /^[a-z0-9._+-]+@resend\.dev$/i.test(email.trim());
}
export function isPlausibleEmail(email: string) {
  return /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/.test(email.trim()) && email.length <= 254;
}

/** Deterministic per-delivery link token, so a retried delivery resends the identical message. */
export function deliveryLinkToken(deliveryId: string) {
  const secret = process.env.SESSION_SECRET;
  if (!secret) throw new PortalError(503, "Email links cannot be created because the server secret is not configured.");
  return createHmac("sha256", secret).update(`portal-email-link:${deliveryId}`).digest("hex");
}

export function previewDigest(parts: { kind: string; targetId: number; to: string; subject: string; text: string }) {
  return createHash("sha256").update(JSON.stringify([parts.kind, parts.targetId, parts.to.toLowerCase(), parts.subject, parts.text])).digest("hex");
}

const escapeHtml = (v: string) => v.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
  .replaceAll('"', "&quot;").replaceAll("'", "&#039;");

function toHtml(text: string) {
  const body = text.split("\n\n").map(block => {
    const lines = block.split("\n");
    if (lines.every(l => l.startsWith("- "))) return `<ul>${lines.map(l => `<li>${escapeHtml(l.slice(2))}</li>`).join("")}</ul>`;
    return `<p>${lines.map(l => escapeHtml(l).replace(/(https:\/\/[^\s<]+)/g, '<a href="$1">$1</a>')).join("<br>")}</p>`;
  }).join("");
  return `<div style="font-family:Arial,sans-serif;line-height:1.6;color:#172033;max-width:600px;margin:0 auto">${body}</div>`;
}

const providerMessage = (data: unknown) => {
  if (data && typeof data === "object") {
    const d = data as { name?: unknown; message?: unknown };
    const parts = [typeof d.name === "string" ? d.name : "", typeof d.message === "string" ? d.message : ""].filter(Boolean);
    if (parts.length) return parts.join(": ").slice(0, 300);
  }
  return "";
};

/**
 * Sends through the Resend connector with an idempotency key derived from the
 * delivery id. Never logs or returns the message body, recipient or link.
 */
export async function sendPortalEmail(input: { deliveryId: string; to: string; subject: string; text: string }): Promise<ProviderOutcome> {
  if (!process.env.RESEND_API_KEY?.trim()) {
    return { status: "rejected", providerStatus: null, providerMessageId: null,
      detail: "Email sending is switched off. Copy the link and share it yourself." };
  }
  let timer: NodeJS.Timeout | undefined;
  try {
    const request = sendResendEmail({
      path: "/emails",
      headers: { "Idempotency-Key": `portal-email/${input.deliveryId}` },
      body: JSON.stringify({
        from: process.env.PORTAL_EMAIL_FROM?.trim() || process.env.RECOVERY_EMAIL_FROM?.trim() || DEFAULT_FROM,
        to: [input.to], subject: input.subject, text: input.text, html: toHtml(input.text),
        tags: [{ name: "category", value: "staff_portal" }],
      }),
    });
    const timeout = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("timeout")), PROVIDER_TIMEOUT_MS); });
    const response = await Promise.race([request, timeout]);
    let data: unknown = null;
    try { data = await response.json(); } catch { data = null; }
    if (response.ok) {
      const id = data && typeof data === "object" && typeof (data as { id?: unknown }).id === "string" ? (data as { id: string }).id : null;
      return { status: "sent", providerStatus: response.status, providerMessageId: id,
        detail: "Accepted by the email service. Inbox delivery is not confirmed." };
    }
    const message = providerMessage(data);
    if (response.status === 409 || response.status === 429 || response.status >= 500) {
      return { status: "retry_needed", providerStatus: response.status, providerMessageId: null,
        detail: `The email service could not confirm the send (status ${response.status})${message ? ` — ${message}` : ""}. Retry this email; it will not be sent twice.` };
    }
    return { status: "rejected", providerStatus: response.status, providerMessageId: null,
      detail: `The email service refused this email (status ${response.status})${message ? ` — ${message}` : ""}. Nothing was sent.` };
  } catch (e) {
    return { status: "retry_needed", providerStatus: null, providerMessageId: null,
      detail: e instanceof Error && e.message === "timeout"
        ? "The email service did not respond in time, so the outcome is unknown. Retry this email; it will not be sent twice."
        : "The email service could not be reached, so the outcome is unknown. Retry this email; it will not be sent twice." };
  } finally {
    if (timer) clearTimeout(timer);
  }
}
