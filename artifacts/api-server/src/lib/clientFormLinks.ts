import { createHash, randomBytes } from "node:crypto";
import type { clientFormLinksTable } from "@workspace/db";
import { clientFormTemplate } from "./clientFormTemplates";

type LinkRow = typeof clientFormLinksTable.$inferSelect;

export const newFormLinkToken = () => randomBytes(32).toString("base64url");
export const hashFormLinkToken = (token: string) => createHash("sha256").update(token).digest("hex");

/** Forms in a link that still exist, in the order the manager chose. */
export const linkForms = (row: LinkRow) => row.formKeys.flatMap((key) => {
  const tpl = clientFormTemplate(key);
  const sub = row.submissions[key];
  return tpl ? [{ key, code: tpl.code, title: tpl.title, submittedAt: sub?.at ?? null, submittedByName: sub?.by ?? null }] : [];
});

export function linkState(row: LinkRow, now = new Date()) {
  if (row.revokedAt) return "cancelled" as const;
  const forms = linkForms(row);
  if (forms.length > 0 && forms.every((f) => f.submittedAt)) return "submitted" as const;
  if (row.expiresAt <= now) return "expired" as const;
  return "active" as const;
}

export const linkSummary = (row: LinkRow) => ({
  id: row.id, recipientName: row.recipientName, createdByName: row.createdByName,
  createdAt: row.createdAt.toISOString(), expiresAt: row.expiresAt.toISOString(),
  revokedAt: row.revokedAt?.toISOString() ?? null, lastOpenedAt: row.lastOpenedAt?.toISOString() ?? null,
  forms: linkForms(row), state: linkState(row),
});
