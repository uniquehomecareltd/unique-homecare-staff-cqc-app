import { jsonb, pgTable, serial, text, timestamp } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

export type ReadinessReportDomainSummary = {
  domainName: string;
  predictedRating: string;
  summary: string;
};

export const readinessReportsTable = pgTable("readiness_reports", {
  id: serial("id").primaryKey(),
  overallRating: text("overall_rating").notNull(),
  overallSummary: text("overall_summary").notNull(),
  domainSummaries: jsonb("domain_summaries").$type<ReadinessReportDomainSummary[]>().notNull(),
  keyStrengths: jsonb("key_strengths").$type<string[]>().notNull(),
  priorityImprovements: jsonb("priority_improvements").$type<string[]>().notNull(),
  inspectionReadiness: text("inspection_readiness").notNull(),
  inspectionReadinessExplanation: text("inspection_readiness_explanation").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const insertReadinessReportSchema = createInsertSchema(readinessReportsTable).omit({ id: true, createdAt: true });
export type InsertReadinessReport = z.infer<typeof insertReadinessReportSchema>;
export type ReadinessReport = typeof readinessReportsTable.$inferSelect;