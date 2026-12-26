import { date, integer, jsonb, pgTable, serial, text, timestamp, varchar } from "drizzle-orm/pg-core";
import { usersTable } from "./auth";

export type SafeguardingHistory = { at: string; action: string; actor: string; notes: string };

// Confidential safeguarding records. Staff may raise a concern; only managers
// read incidents and their documents. Never included in AI or evidence reviews.
export const safeguardingIncidentsTable = pgTable("safeguarding_incidents", {
  id: serial("id").primaryKey(),
  requestId: text("request_id").notNull().unique(),
  reportedBy: varchar("reported_by").references(() => usersTable.id),
  reporterName: text("reporter_name").notNull(),
  occurredOn: date("occurred_on", { mode: "string" }).notNull(),
  location: text("location").notNull().default(""),
  peopleInvolved: text("people_involved").notNull(),
  concernType: text("concern_type").notNull(),
  description: text("description").notNull(),
  immediateAction: text("immediate_action").notNull().default(""),
  status: text("status").notNull().default("reported"),
  riskLevel: text("risk_level").notNull().default("not_assessed"),
  localAuthorityReferral: text("local_authority_referral").notNull().default(""),
  cqcNotification: text("cqc_notification").notNull().default(""),
  policeNotification: text("police_notification").notNull().default(""),
  otherAgencies: text("other_agencies").notNull().default(""),
  managerNotes: text("manager_notes").notNull().default(""),
  outcome: text("outcome").notNull().default(""),
  revision: integer("revision").notNull().default(0),
  history: jsonb("history").$type<SafeguardingHistory[]>().notNull().default([]),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const safeguardingDocumentsTable = pgTable("safeguarding_documents", {
  id: text("id").primaryKey(),
  incidentId: integer("incident_id").notNull().references(() => safeguardingIncidentsTable.id),
  uploadedBy: varchar("uploaded_by").references(() => usersTable.id),
  fileName: text("file_name").notNull(),
  contentType: text("content_type").notNull(),
  size: integer("size").notNull(),
  generation: text("generation"),
  scanToken: text("scan_token"),
  scanStartedAt: timestamp("scan_started_at", { withTimezone: true }),
  status: text("status").notNull().default("pending"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});
