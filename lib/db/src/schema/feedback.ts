import { date, integer, pgTable, serial, text, timestamp } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

export const feedbackRecordsTable = pgTable("feedback_records", {
  id: serial("id").primaryKey(),
  type: text("type").notNull(),
  feedbackDate: date("feedback_date", { mode: "string" }).notNull(),
  title: text("title").notNull(),
  sourceName: text("source_name"),
  sourceRelationship: text("source_relationship"),
  category: text("category"),
  details: text("details").notNull(),
  priority: text("priority").notNull().default("Medium"),
  status: text("status").notNull().default("Open"),
  responseNotes: text("response_notes"),
  outcome: text("outcome"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
});

export const feedbackActionsTable = pgTable("feedback_actions", {
  id: serial("id").primaryKey(),
  feedbackId: integer("feedback_id")
    .notNull()
    .references(() => feedbackRecordsTable.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
  owner: text("owner"),
  dueDate: date("due_date", { mode: "string" }),
  status: text("status").notNull().default("Not Started"),
  completionNotes: text("completion_notes"),
  completedAt: timestamp("completed_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
});

export const insertFeedbackRecordSchema = createInsertSchema(feedbackRecordsTable).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});
export const insertFeedbackActionSchema = createInsertSchema(feedbackActionsTable).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export type InsertFeedbackRecord = z.infer<typeof insertFeedbackRecordSchema>;
export type FeedbackRecord = typeof feedbackRecordsTable.$inferSelect;
export type InsertFeedbackAction = z.infer<typeof insertFeedbackActionSchema>;
export type FeedbackAction = typeof feedbackActionsTable.$inferSelect;