import { integer, pgTable, serial, text, timestamp, uniqueIndex, varchar, check } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

export const DATA_REVIEW_RECORD_TYPES = ["action", "evidence", "audit", "responsive_care"] as const;
export type DataReviewRecordType = (typeof DATA_REVIEW_RECORD_TYPES)[number];

export const DATA_REVIEW_DECISIONS = ["confirmed_real", "archived", "misfiled_hr"] as const;
export type DataReviewDecision = (typeof DATA_REVIEW_DECISIONS)[number];

export const managerDataReviewsTable = pgTable(
  "manager_data_reviews",
  {
    id: serial("id").primaryKey(),
    recordType: text("record_type").notNull(),
    recordId: integer("record_id").notNull(),
    decision: text("decision").notNull(),
    note: text("note"),
    decidedById: varchar("decided_by_id"),
    decidedByName: text("decided_by_name").notNull(),
    decidedAt: timestamp("decided_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("manager_data_reviews_record_unique").on(table.recordType, table.recordId),
    check("manager_data_reviews_type_check", sql`${table.recordType} in ('action', 'evidence', 'audit', 'responsive_care')`),
    check("manager_data_reviews_decision_check", sql`${table.decision} in ('confirmed_real', 'archived', 'misfiled_hr')`),
  ],
);

export type ManagerDataReview = typeof managerDataReviewsTable.$inferSelect;
export type InsertManagerDataReview = typeof managerDataReviewsTable.$inferInsert;
