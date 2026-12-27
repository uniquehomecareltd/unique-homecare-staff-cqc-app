import { pgTable, text, serial, integer, timestamp } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

export const familySurveysTable = pgTable("family_surveys", {
  id: serial("id").primaryKey(),
  serviceUserName: text("service_user_name").notNull(),
  respondentName: text("respondent_name"),
  respondentRelationship: text("respondent_relationship"),
  token: text("token").notNull(),
  status: text("status").notNull().default("pending"),
  punctualityRating: integer("punctuality_rating"),
  punctualityNotes: text("punctuality_notes"),
  kindnessRating: integer("kindness_rating"),
  kindnessNotes: text("kindness_notes"),
  professionalismRating: integer("professionalism_rating"),
  professionalismNotes: text("professionalism_notes"),
  communicationRating: integer("communication_rating"),
  communicationNotes: text("communication_notes"),
  careQualityRating: integer("care_quality_rating"),
  careQualityNotes: text("care_quality_notes"),
  respectedRating: integer("respected_rating"),
  respectedNotes: text("respected_notes"),
  overallRating: integer("overall_rating"),
  additionalComments: text("additional_comments"),
  wouldRecommend: text("would_recommend"),
  submittedAt: timestamp("submitted_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
});

export const insertFamilySurveySchema = createInsertSchema(familySurveysTable).omit({ id: true, createdAt: true, updatedAt: true });
export type InsertFamilySurvey = z.infer<typeof insertFamilySurveySchema>;
export type FamilySurvey = typeof familySurveysTable.$inferSelect;
