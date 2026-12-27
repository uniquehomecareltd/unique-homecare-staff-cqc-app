import { pgTable, text, serial, integer, timestamp } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

export const kloeQuestionsTable = pgTable("kloe_questions", {
  id: serial("id").primaryKey(),
  kloeId: integer("kloe_id").notNull(),
  questionText: text("question_text").notNull(),
  helpText: text("help_text"),
  optionsJson: text("options_json"),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const insertKloeQuestionSchema = createInsertSchema(kloeQuestionsTable).omit({ id: true, createdAt: true });
export type InsertKloeQuestion = z.infer<typeof insertKloeQuestionSchema>;
export type KloeQuestion = typeof kloeQuestionsTable.$inferSelect;
