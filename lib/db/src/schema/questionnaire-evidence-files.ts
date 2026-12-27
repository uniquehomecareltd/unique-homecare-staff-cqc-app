import { pgTable, text, serial, integer, timestamp } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

export const questionnaireEvidenceFilesTable = pgTable("questionnaire_evidence_files", {
  id: serial("id").primaryKey(),
  questionnaireId: integer("questionnaire_id").notNull(),
  questionId: integer("question_id").notNull(),
  objectPath: text("object_path").notNull(),
  fileName: text("file_name").notNull(),
  fileType: text("file_type").notNull().default("application/octet-stream"),
  fileSize: integer("file_size").notNull().default(0),
  uploadedBy: text("uploaded_by"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const insertQuestionnaireEvidenceFileSchema = createInsertSchema(
  questionnaireEvidenceFilesTable
).omit({ id: true, createdAt: true });

export type InsertQuestionnaireEvidenceFile = z.infer<typeof insertQuestionnaireEvidenceFileSchema>;
export type QuestionnaireEvidenceFile = typeof questionnaireEvidenceFilesTable.$inferSelect;
