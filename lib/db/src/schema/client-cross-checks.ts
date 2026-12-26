import { integer, jsonb, pgTable, text, timestamp, uuid, varchar } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { clientProfilesTable } from "./clients";
import { usersTable } from "./auth";

export type CrossCheckIds = {
  feedback: number[]; spotChecks: number[]; audits: number[];
  familySurveys: number[]; responsiveCare: number[]; carePlans: number[]; sourceDocuments: string[];
};
export type CrossCheckFinding = {
  type: "supported" | "possible_discrepancy" | "missing_evidence";
  summary: string;
  sourceRefs: string[];
  sourceHashes?: Record<string, string>;
  kloeQuestionId: number | null;
};
export const clientCrossChecksTable = pgTable("client_cross_checks", {
  profileId: uuid("profile_id").primaryKey().references(() => clientProfilesTable.id, { onDelete: "cascade" }),
  enabled: integer("enabled").notNull().default(0),
  acknowledgedAt: timestamp("acknowledged_at", { withTimezone: true }),
  acknowledgedBy: varchar("acknowledged_by").references(() => usersTable.id, { onDelete: "set null" }),
  version: integer("version").notNull().default(1),
  consentVersion: integer("consent_version").notNull().default(1),
  sourceIds: jsonb("source_ids").$type<CrossCheckIds>().notNull().default({
    feedback: [], spotChecks: [], audits: [], familySurveys: [], responsiveCare: [], carePlans: [], sourceDocuments: [],
  }),
  status: text("status").notNull().default("pending"),
  fingerprint: text("fingerprint"),
  findings: jsonb("findings").$type<CrossCheckFinding[]>().notNull().default([]),
  error: text("error"),
  analysedAt: timestamp("analysed_at", { withTimezone: true }),
  model: text("model"),
  profileVersion: integer("profile_version"),
  leaseToken: uuid("lease_token"),
  leaseUntil: timestamp("lease_until", { withTimezone: true }),
});
export const insertClientCrossCheckSchema = createInsertSchema(clientCrossChecksTable).omit({ profileId: true });
export type ClientCrossCheck = typeof clientCrossChecksTable.$inferSelect;
export type InsertClientCrossCheck = z.infer<typeof insertClientCrossCheckSchema>;