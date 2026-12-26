import { boolean, date, integer, jsonb, pgTable, serial, text, timestamp, uniqueIndex, varchar } from "drizzle-orm/pg-core";
import { usersTable } from "./auth";

export type HealthAnswer = {
  questionKey: string;
  response: "yes" | "no" | "discuss" | "prefer_not_to_say";
  notes: string;
};

// Deliberately separate from survey/evidence tables consumed by AI reviews.
export const healthRoundsTable = pgTable("staff_health_rounds", {
  id: serial("id").primaryKey(),
  requestId: text("request_id").notNull().unique(),
  createdBy: varchar("created_by").notNull().references(() => usersTable.id),
  title: text("title").notNull(),
  dueDate: date("due_date", { mode: "string" }),
  instructions: text("instructions").notNull().default(""),
  templateVersion: integer("template_version").notNull().default(1),
  status: text("status").notNull().default("open"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const healthFormsTable = pgTable("staff_health_forms", {
  id: serial("id").primaryKey(),
  roundId: integer("round_id").notNull().references(() => healthRoundsTable.id),
  userId: varchar("user_id").notNull().references(() => usersTable.id),
  status: text("status").notNull().default("assigned"),
  revision: integer("revision").notNull().default(0),
  answers: jsonb("answers").$type<HealthAnswer[]>().notNull().default([]),
  acknowledged: boolean("acknowledged").notNull().default(false),
  submittedAt: timestamp("submitted_at", { withTimezone: true }),
}, table => [uniqueIndex("staff_health_form_round_owner").on(table.roundId, table.userId)]);
