import { integer, jsonb, pgTable, serial, text, timestamp, uniqueIndex, varchar } from "drizzle-orm/pg-core";
import { usersTable } from "./auth";
import { clientsTable } from "./clients";

export type ClientFormHistory = { at: string; action: string; actor: string; notes: string };

// Online versions of the organisation's client admission and assessment paperwork.
// One editable record per client per form; completion is recorded with who and when.
export const clientFormsTable = pgTable("care_client_forms", {
  id: serial("id").primaryKey(),
  clientId: integer("client_id").notNull().references(() => clientsTable.id, { onDelete: "cascade" }),
  formKey: text("form_key").notNull(),
  templateVersion: integer("template_version").notNull(),
  answers: jsonb("answers").$type<Record<string, string>>().notNull().default({}),
  status: text("status").$type<"draft" | "completed">().notNull().default("draft"),
  revision: integer("revision").notNull().default(1),
  updatedBy: varchar("updated_by").references(() => usersTable.id, { onDelete: "set null" }),
  updatedByName: text("updated_by_name").notNull().default(""),
  completedByName: text("completed_by_name"),
  completedAt: timestamp("completed_at", { withTimezone: true }),
  history: jsonb("history").$type<ClientFormHistory[]>().notNull().default([]),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex("care_client_forms_client_form_idx").on(t.clientId, t.formKey)]);

export type ClientFormLinkSubmission = { at: string; by: string };

// Private links that let a client or their representative fill in and sign one
// or more chosen forms without an account. Only a hash of the token is stored;
// each form can be sent back once and returns to managers as a draft for checking.
export const clientFormLinksTable = pgTable("care_client_form_links", {
  id: serial("id").primaryKey(),
  clientId: integer("client_id").notNull().references(() => clientsTable.id, { onDelete: "cascade" }),
  formKeys: text("form_keys").array().notNull(),
  tokenHash: text("token_hash").notNull().unique(),
  recipientName: text("recipient_name").notNull(),
  createdBy: varchar("created_by").references(() => usersTable.id, { onDelete: "set null" }),
  createdByName: text("created_by_name").notNull().default(""),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
  lastOpenedAt: timestamp("last_opened_at", { withTimezone: true }),
  submissions: jsonb("submissions").$type<Record<string, ClientFormLinkSubmission>>().notNull().default({}),
});
