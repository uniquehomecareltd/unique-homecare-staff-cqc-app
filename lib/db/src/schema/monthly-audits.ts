import { date, integer, pgTable, serial, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

export const monthlyAuditsTable = pgTable(
  "monthly_audits",
  {
    id: serial("id").primaryKey(),
    clientName: text("client_name").notNull(),
    clientIdentifier: text("client_identifier"),
    month: text("month").notNull(),
    status: text("status").notNull().default("draft"),
    notes: text("notes"),
    signedOffAt: timestamp("signed_off_at", { withTimezone: true }),
    signedOffById: text("signed_off_by_id"),
    signedOffByName: text("signed_off_by_name"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
  },
  (table) => [
    uniqueIndex("monthly_audits_identifier_month_idx")
      .on(sql`lower(${table.clientIdentifier})`, table.month)
      .where(
        sql`${table.clientIdentifier} is not null and btrim(${table.clientIdentifier}) <> ''`,
      ),
    uniqueIndex("monthly_audits_client_month_idx")
      .on(sql`lower(${table.clientName})`, table.month)
      .where(
        sql`${table.clientIdentifier} is null or btrim(${table.clientIdentifier}) = ''`,
      ),
  ],
);

export const monthlyAuditChecksTable = pgTable(
  "monthly_audit_checks",
  {
    id: serial("id").primaryKey(),
    auditId: integer("audit_id")
      .notNull()
      .references(() => monthlyAuditsTable.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    section: text("section").notNull(),
    label: text("label").notNull(),
    status: text("status").notNull().default("pending"),
    notes: text("notes"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
  },
  (table) => [
    uniqueIndex("monthly_audit_checks_audit_key_idx").on(table.auditId, table.key),
  ],
);

export const monthlyAuditActionsTable = pgTable("monthly_audit_actions", {
  id: serial("id").primaryKey(),
  auditId: integer("audit_id")
    .notNull()
    .references(() => monthlyAuditsTable.id, { onDelete: "cascade" }),
  checkId: integer("check_id")
    .notNull()
    .references(() => monthlyAuditChecksTable.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
  owner: text("owner").notNull(),
  deadline: date("deadline", { mode: "string" }).notNull(),
  completed: text("completed").notNull().default("false"),
  notes: text("notes"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
});

export const insertMonthlyAuditSchema = createInsertSchema(monthlyAuditsTable).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
  signedOffAt: true,
  signedOffById: true,
  signedOffByName: true,
});
export const insertMonthlyAuditCheckSchema = createInsertSchema(monthlyAuditChecksTable).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});
export const insertMonthlyAuditActionSchema = createInsertSchema(monthlyAuditActionsTable).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export type InsertMonthlyAudit = z.infer<typeof insertMonthlyAuditSchema>;
export type MonthlyAudit = typeof monthlyAuditsTable.$inferSelect;
export type InsertMonthlyAuditCheck = z.infer<typeof insertMonthlyAuditCheckSchema>;
export type MonthlyAuditCheck = typeof monthlyAuditChecksTable.$inferSelect;
export type InsertMonthlyAuditAction = z.infer<typeof insertMonthlyAuditActionSchema>;
export type MonthlyAuditAction = typeof monthlyAuditActionsTable.$inferSelect;