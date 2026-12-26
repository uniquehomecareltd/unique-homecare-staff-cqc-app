import { pgTable, serial, integer, text, timestamp } from "drizzle-orm/pg-core";

export const actionProposalsTable = pgTable("action_proposals", {
  id: serial("id").primaryKey(),
  sourceKey: text("source_key").notNull().unique(),
  sourceHash: text("source_hash").notNull(),
  sourceLabel: text("source_label").notNull(),
  sourceHref: text("source_href").notNull(),
  sourceRefs: text("source_refs").array().notNull().default([]),
  auditFindingId: integer("audit_finding_id"),
  serviceFingerprint: text("service_fingerprint"),
  kloeId: integer("kloe_id").notNull(),
  title: text("title").notNull(),
  description: text("description").notNull(),
  status: text("status").notNull().default("proposed"),
  actionId: integer("action_id"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
});