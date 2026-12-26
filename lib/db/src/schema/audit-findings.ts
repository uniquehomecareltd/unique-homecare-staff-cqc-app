import { pgTable, serial, integer, text, timestamp, boolean, jsonb } from "drizzle-orm/pg-core";
import type { AuditSource } from "./audit-drafts";

export const auditFindingsTable = pgTable("audit_findings", {
  id: serial("id").primaryKey(),
  auditId: integer("audit_id").notNull(),
  kloeId: integer("kloe_id").notNull(),
  title: text("title").notNull(),
  detail: text("detail").notNull(),
  findingType: text("finding_type").notNull().default("observation"),
  documentId: integer("document_id"),
  evidenceId: integer("evidence_id"),
  aiSuggestion: boolean("ai_suggestion").notNull().default(false),
  sourceCitations: jsonb("source_citations").$type<AuditSource[]>().notNull().default([]),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
});