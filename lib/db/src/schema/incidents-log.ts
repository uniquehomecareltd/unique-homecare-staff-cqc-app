// KLO93: additive tables for the Incidents & Health Concerns Log and Paper MAR reconciliation.
// New tables only; no existing table is altered.
import { boolean, date, integer, pgTable, serial, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";

export const incidentsLogTable = pgTable("incidents", {
  id: serial("id").primaryKey(),
  clientName: text("client_name").notNull(),
  incidentDate: date("incident_date", { mode: "string" }).notNull(),
  category: text("category").notNull().default("Health Concern"),
  severity: text("severity").notNull().default("Monitoring"),
  summary: text("summary").notNull().default(""),
  actionsTaken: text("actions_taken").notNull().default(""),
  cqcReg18Notifiable: text("cqc_reg18_notifiable").notNull().default("pending"),
  cqcReg18Rationale: text("cqc_reg18_rationale").notNull().default(""),
  cqcNotifiedDate: date("cqc_notified_date", { mode: "string" }),
  status: text("status").notNull().default("Open"),
  createdBy: text("created_by").notNull().default(""),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
});

export const paperMarChecksTable = pgTable("paper_mar_checks", {
  id: serial("id").primaryKey(),
  clientName: text("client_name").notNull(),
  month: text("month").notNull(),
  paperMarReceived: boolean("paper_mar_received").notNull().default(false),
  reconciledWithEmar: boolean("reconciled_with_emar").notNull().default(false),
  discrepancies: text("discrepancies").notNull().default(""),
  checkedBy: text("checked_by").notNull().default(""),
  checkedAt: timestamp("checked_at", { withTimezone: true }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
}, (t) => [uniqueIndex("paper_mar_checks_client_month_idx").on(t.clientName, t.month)]);

export type IncidentLogRecord = typeof incidentsLogTable.$inferSelect;
export type PaperMarCheck = typeof paperMarChecksTable.$inferSelect;
