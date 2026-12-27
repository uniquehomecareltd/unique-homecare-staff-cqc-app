import { pgTable, serial, integer, text, timestamp, jsonb, boolean } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";

export type AuditSource = { ref: string; hash: string; label: string; href: string };
export type AuditProvenance = { reviewKey: string; fingerprint: string; reviewedAt: string;
  sources: AuditSource[]; exclusions: { label: string; reason: string }[] };
export type AuditDraftFinding = { key: string; title: string; detail: string; selected: boolean;
  kloeId: number; suggestionType: "supported" | "possible_discrepancy" | "missing_evidence";
  originalSummary: string; sources: AuditSource[] };
export const auditDraftSettingsTable = pgTable("audit_draft_settings", {
  id: integer("id").primaryKey().default(1),
  enabled: boolean("enabled").notNull().default(false),
  version: integer("version").notNull().default(0),
  acknowledgedBy: text("acknowledged_by"),
});
export const auditDraftsTable = pgTable("audit_drafts", {
  id: serial("id").primaryKey(),
  reviewKey: text("review_key").notNull().unique(),
  status: text("status").notNull().default("draft"),
  revision: integer("revision").notNull().default(0),
  title: text("title").notNull(),
  notes: text("notes").notNull(),
  findings: jsonb("findings").$type<AuditDraftFinding[]>().notNull(),
  provenance: jsonb("provenance").$type<AuditProvenance>().notNull(),
  auditId: integer("audit_id"),
  decidedBy: text("decided_by"),
  decidedAt: timestamp("decided_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});
export const insertAuditDraftSchema = createInsertSchema(auditDraftsTable).omit({ id: true, createdAt: true });
export type AuditDraft = typeof auditDraftsTable.$inferSelect;