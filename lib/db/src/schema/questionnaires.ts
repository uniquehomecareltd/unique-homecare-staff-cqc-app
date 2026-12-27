import { pgTable, text, serial, integer, timestamp } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

export const questionnairesTable = pgTable("questionnaires", {
  id: serial("id").primaryKey(),
  kloeId: integer("kloe_id").notNull(),
  status: text("status").notNull().default("draft"),
  completedBy: text("completed_by"),
  notes: text("notes"),
  overallRating: text("overall_rating"),
  shareToken: text("share_token"),
  reviewPeriod: text("review_period"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
});

export const insertQuestionnaireSchema = createInsertSchema(questionnairesTable).omit({ id: true, createdAt: true, updatedAt: true });
export type InsertQuestionnaire = z.infer<typeof insertQuestionnaireSchema>;
export type Questionnaire = typeof questionnairesTable.$inferSelect;
