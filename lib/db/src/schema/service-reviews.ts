import { pgTable, integer, text, timestamp, jsonb } from "drizzle-orm/pg-core";

export type ServiceFinding = {
  type: "supported" | "possible_discrepancy" | "missing_evidence" |
    "strength_toward_outstanding" | "open_action";
  summary: string;
  sourceRefs: string[];
  kloeQuestionId: number | null;
};
export type ServiceReviewNode = { ids: number[]; summary: string };
export const serviceReviewsTable = pgTable("service_reviews", {
  id: integer("id").primaryKey().default(1),
  enabled: integer("enabled").notNull().default(0),
  consentVersion: integer("consent_version").notNull().default(0),
  acknowledgedBy: text("acknowledged_by"),
  acknowledgedAt: timestamp("acknowledged_at", { withTimezone: true }),
  version: integer("version").notNull().default(0),
  status: text("status").notNull().default("off"),
  error: text("error"),
  fingerprint: text("fingerprint"),
  cursor: integer("cursor").notNull().default(0),
  intermediate: jsonb("intermediate").$type<ServiceFinding[]>().notNull().default([]),
  synthesisNodes: jsonb("synthesis_nodes").$type<ServiceReviewNode[] | null>(),
  synthesisPasses: integer("synthesis_passes").notNull().default(0),
  stepAttempts: integer("step_attempts").notNull().default(0),
  retryAvailableAt: timestamp("retry_available_at", { withTimezone: true }),
  findings: jsonb("findings").$type<ServiceFinding[]>().notNull().default([]),
  included: jsonb("included").$type<{ ref: string; hash: string; label: string; href: string }[]>().notNull().default([]),
  completedAt: timestamp("completed_at", { withTimezone: true }),
  leaseToken: text("lease_token"),
  leaseUntil: timestamp("lease_until", { withTimezone: true }),
});