import { pgTable, text, serial, integer, timestamp } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

export const staffSurveysTable = pgTable("staff_surveys", {
  id: serial("id").primaryKey(),
  token: text("token").notNull(),
  staffName: text("staff_name").notNull(),
  staffRole: text("staff_role"),
  supervisorName: text("supervisor_name"),
  surveyType: text("survey_type").notNull().default("supervision"),
  status: text("status").notNull().default("draft"),
  overallNotes: text("overall_notes"),
  agreedActions: text("agreed_actions"),
  nextReviewDate: text("next_review_date"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
});

export const staffSurveyAnswersTable = pgTable("staff_survey_answers", {
  id: serial("id").primaryKey(),
  surveyId: integer("survey_id").notNull(),
  section: text("section").notNull(),
  questionKey: text("question_key").notNull(),
  rating: integer("rating"),
  notes: text("notes"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
});

export const insertStaffSurveySchema = createInsertSchema(staffSurveysTable).omit({ id: true, createdAt: true, updatedAt: true });
export type InsertStaffSurvey = z.infer<typeof insertStaffSurveySchema>;
export type StaffSurvey = typeof staffSurveysTable.$inferSelect;

export const insertStaffSurveyAnswerSchema = createInsertSchema(staffSurveyAnswersTable).omit({ id: true, createdAt: true, updatedAt: true });
export type InsertStaffSurveyAnswer = z.infer<typeof insertStaffSurveyAnswerSchema>;
export type StaffSurveyAnswer = typeof staffSurveyAnswersTable.$inferSelect;
