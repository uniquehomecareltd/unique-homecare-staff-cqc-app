import { sql } from "drizzle-orm";
import { check, date, integer, pgTable, serial, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { evidenceTable } from "./evidence";
import { kloesTable } from "./kloes";

export const responsiveCareTable = pgTable(
  "responsive_care",
  {
    id: serial("id").primaryKey(),
    seedKey: text("seed_key").unique(),
    clientName: text("client_name").notNull(),
    identifiedDate: date("identified_date", { mode: "string" }),
    requestIdentified: text("request_identified").notNull(),
    raisedBy: text("raised_by").notNull(),
    triggerType: text("trigger_type").notNull(),
    actionTaken: text("action_taken").notNull(),
    implementedDate: date("implemented_date", { mode: "string" }),
    decisionParticipants: text("decision_participants"),
    responseSpeed: text("response_speed"),
    differenceMade: text("difference_made").notNull(),
    outcomeDirection: text("outcome_direction").notNull().default("Not yet known"),
    impactAreas: text("impact_areas").array().notNull().default([]),
    status: text("status").notNull().default("Open"),
    kloeId: integer("kloe_id").references(() => kloesTable.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
  },
  (table) => [
    check("responsive_care_status_check", sql`${table.status} in ('Open', 'Monitoring', 'Completed')`),
    check("responsive_care_raised_by_check", sql`${table.raisedBy} in ('Client', 'Family', 'Staff', 'Professional', 'Audit', 'Other')`),
    check("responsive_care_trigger_type_check", sql`${table.triggerType} in ('Client request', 'Family feedback', 'Deterioration', 'Increased risk', 'Changing circumstances', 'Audit finding', 'Other')`),
    check("responsive_care_outcome_direction_check", sql`${table.outcomeDirection} in ('Improved', 'Maintained', 'No change', 'Deteriorated', 'Not yet known')`),
  ],
);

export const appDataSeedsTable = pgTable("app_data_seeds", {
  key: text("key").primaryKey(),
  appliedAt: timestamp("applied_at", { withTimezone: true }).notNull().defaultNow(),
});

export const responsiveCareEvidenceLinksTable = pgTable(
  "responsive_care_evidence_links",
  {
    id: serial("id").primaryKey(),
    responsiveCareId: integer("responsive_care_id").notNull().references(() => responsiveCareTable.id, { onDelete: "cascade" }),
    evidenceId: integer("evidence_id").notNull().references(() => evidenceTable.id, { onDelete: "cascade" }),
  },
  (table) => [
    uniqueIndex("responsive_care_evidence_links_unique").on(table.responsiveCareId, table.evidenceId),
  ],
);

export const insertResponsiveCareSchema = createInsertSchema(responsiveCareTable).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export type InsertResponsiveCare = z.infer<typeof insertResponsiveCareSchema>;
export type ResponsiveCare = typeof responsiveCareTable.$inferSelect;