import { pgTable, text, serial, timestamp, date, integer, jsonb } from "drizzle-orm/pg-core";
import type { AuditProvenance } from "./audit-drafts";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

export const auditsTable = pgTable("audits", {
  id: serial("id").primaryKey(),
  title: text("title").notNull(),
  auditDate: date("audit_date", { mode: "string" }),
  recordKind: text("record_kind").notNull().default("inspection"),
  provenance: jsonb("provenance").$type<AuditProvenance>(),
  overallRating: text("overall_rating"),
  notes: text("notes"),
  conductedBy: text("conducted_by"),
  inspectionType: text("inspection_type"),
  reportDocumentId: integer("report_document_id"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
});

export const insertAuditSchema = createInsertSchema(auditsTable).omit({ id: true, createdAt: true, updatedAt: true });
export type InsertAudit = z.infer<typeof insertAuditSchema>;
export type Audit = typeof auditsTable.$inferSelect;
