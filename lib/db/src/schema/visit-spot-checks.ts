import { boolean, date, integer, jsonb, pgTable, serial, text, timestamp, varchar } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { sql } from "drizzle-orm";
import { usersTable } from "./auth";

export type VisitObservation = {
  key: string;
  status: "pending" | "meets_standard" | "concern" | "not_observed" | "not_applicable";
  notes: string;
};
export type VisitTrainingNeed = {
  subject: "medication" | "moving_handling" | "safeguarding" | "infection_control" | "dementia" |
    "communication" | "documentation" | "nutrition_hydration" | "other";
  carerRequest: string;
  mentorRecommendation: string;
  actionRequired: string;
};

export const visitSpotChecksTable = pgTable("visit_spot_checks", {
  id: serial("id").primaryKey(),
  mentorId: varchar("mentor_id").notNull().references(() => usersTable.id),
  mentorName: text("mentor_name").notNull(),
  staffObserved: text("staff_observed"),
  clientIdentifier: text("client_identifier"),
  visitDate: date("visit_date", { mode: "string" }),
  visitTime: text("visit_time"),
  purpose: text("purpose"),
  consentResponse: text("consent_response").notNull().default("pending"),
  consentNotes: text("consent_notes"),
  strengths: text("strengths"),
  feedback: text("feedback"),
  trainingAssessment: text("training_assessment").notNull().default("pending"),
  trainingNeeds: jsonb("training_needs").$type<VisitTrainingNeed[]>().notNull().default(sql`'[]'::jsonb`),
  observations: jsonb("observations").$type<VisitObservation[]>().notNull(),
  status: text("status").notNull().default("draft"),
  submittedAt: timestamp("submitted_at", { withTimezone: true }),
  reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
  reviewedById: varchar("reviewed_by_id").references(() => usersTable.id),
  reviewedByName: text("reviewed_by_name"),
  reviewNotes: text("review_notes"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
});

export const visitSpotCheckActionsTable = pgTable("visit_spot_check_actions", {
  id: serial("id").primaryKey(),
  checkId: integer("check_id").notNull().references(() => visitSpotChecksTable.id, { onDelete: "cascade" }),
  observationKey: text("observation_key"),
  title: text("title").notNull(),
  owner: text("owner").notNull(),
  dueDate: date("due_date", { mode: "string" }).notNull(),
  completed: boolean("completed").notNull().default(false),
  completionNotes: text("completion_notes"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
});

export const insertVisitSpotCheckSchema = createInsertSchema(visitSpotChecksTable).omit({ id: true, createdAt: true, updatedAt: true });
export const insertVisitSpotCheckActionSchema = createInsertSchema(visitSpotCheckActionsTable).omit({ id: true, createdAt: true, updatedAt: true });
export type VisitSpotCheck = typeof visitSpotChecksTable.$inferSelect;
export type VisitSpotCheckAction = typeof visitSpotCheckActionsTable.$inferSelect;
export type InsertVisitSpotCheck = z.infer<typeof insertVisitSpotCheckSchema>;