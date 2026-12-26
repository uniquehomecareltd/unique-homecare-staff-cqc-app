import { ReplitConnectors } from "@replit/connectors-sdk";

const connectors = new ReplitConnectors();
const DEFAULT_PUBLIC_APP_URL = "https://homecare-kloe-cqc.replit.app";
const DEFAULT_FROM = "Unique Homecare <onboarding@resend.dev>";

function escapeHtml(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function getPublicAppUrl() {
  const configured = process.env.PUBLIC_APP_URL?.trim() || DEFAULT_PUBLIC_APP_URL;
  const url = new URL(configured);
  if (url.protocol !== "https:") {
    throw new Error("PUBLIC_APP_URL must use HTTPS.");
  }
  return url;
}

export async function sendPinRecoveryEmail({
  to,
  name,
  staffCode,
  token,
}: {
  to: string;
  name: string;
  staffCode: string;
  token: string;
}) {
  const resetUrl = new URL(`reset-pin/${encodeURIComponent(token)}`, getPublicAppUrl()).toString();
  const safeName = escapeHtml(name);
  const safeStaffCode = escapeHtml(staffCode);

  const response = await connectors.proxy("resend", "/emails", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      from: process.env.RECOVERY_EMAIL_FROM?.trim() || DEFAULT_FROM,
      to: [to],
      subject: "Reset your Unique Homecare PIN",
      text: [
        `Hello ${name},`,
        "",
        "A request was made to reset the PIN for your Unique Homecare CQC Compliance account.",
        `Your staff code is: ${staffCode}`,
        "",
        `Reset your PIN: ${resetUrl}`,
        "",
        "This link expires in one hour and can only be used once.",
        "If you did not request this, you can ignore this email. Your current PIN has not been changed.",
      ].join("\n"),
      html: `
        <div style="font-family:Arial,sans-serif;line-height:1.6;color:#172033;max-width:600px;margin:0 auto">
          <h1 style="font-size:22px">Reset your Unique Homecare PIN</h1>
          <p>Hello ${safeName},</p>
          <p>A request was made to reset the PIN for your Unique Homecare CQC Compliance account.</p>
          <p>Your staff code is: <strong>${safeStaffCode}</strong></p>
          <p style="margin:28px 0">
            <a href="${resetUrl}" style="background:#0f9f86;color:#fff;text-decoration:none;padding:12px 18px;border-radius:6px;display:inline-block">
              Reset PIN
            </a>
          </p>
          <p>This link expires in one hour and can only be used once.</p>
          <p style="color:#667085;font-size:14px">If you did not request this, you can ignore this email. Your current PIN has not been changed.</p>
        </div>
      `,
    }),
  });

  if (!response.ok) {
    throw new Error(`Recovery email provider returned status ${response.status}.`);
  }
}