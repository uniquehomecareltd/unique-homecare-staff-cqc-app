import { pgTable, text, serial, integer, timestamp } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

export const questionnaireAnswersTable = pgTable("questionnaire_answers", {
  id: serial("id").primaryKey(),
  questionnaireId: integer("questionnaire_id").notNull(),
  questionId: integer("question_id").notNull(),
  response: text("response"),
  evidenceNotes: text("evidence_notes"),
  actionsRequired: text("actions_required"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
});

export const insertQuestionnaireAnswerSchema = createInsertSchema(questionnaireAnswersTable).omit({ id: true, createdAt: true, updatedAt: true });
export type InsertQuestionnaireAnswer = z.infer<typeof insertQuestionnaireAnswerSchema>;
export type QuestionnaireAnswer = typeof questionnaireAnswersTable.$inferSelect;
