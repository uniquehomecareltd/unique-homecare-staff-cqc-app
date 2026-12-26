import { integer, jsonb, pgTable, text, timestamp, uuid, varchar, index } from "drizzle-orm/pg-core";
import { clientsTable, clientPlansTable } from "./clients";
import { usersTable } from "./auth";

// Intermediate evidence is private; only the final node is exposed by the API.
export const carePlanPreviewsTable = pgTable("care_plan_previews", {
  id: uuid("id").primaryKey(),
  clientId: integer("client_id").notNull().references(() => clientsTable.id, { onDelete: "cascade" }),
  planId: integer("plan_id").notNull().references(() => clientPlansTable.id, { onDelete: "cascade" }),
  userId: varchar("user_id").notNull().references(() => usersTable.id, { onDelete: "cascade" }),
  question: text("question").notNull(),
  fingerprint: text("fingerprint").notNull(),
  status: text("status").$type<"pending" | "running" | "retry_required" | "ready">().notNull().default("pending"),
  outputs: jsonb("outputs").$type<string[]>().notNull().default([]),
  totalSteps: integer("total_steps").notNull(),
  leaseToken: uuid("lease_token"),
  leaseUntil: timestamp("lease_until", { withTimezone: true }),
  diagnostic: text("diagnostic"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("care_plan_previews_owner_idx").on(t.userId, t.clientId, t.planId)]);

// Admission survives source/job/account deletion until the provider settles or
// its lease expires. No evidence is stored here and no cascading FK may free an
// active provider slot. Expired entries age out during admission.
export const carePlanPreviewCallsTable = pgTable("care_plan_preview_calls", {
  token: uuid("token").primaryKey(),
  userId: varchar("user_id").notNull(),
  previewId: uuid("preview_id").notNull(),
  step: integer("step").notNull(),
  startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
  leaseUntil: timestamp("lease_until", { withTimezone: true }).notNull(),
  releasedAt: timestamp("released_at", { withTimezone: true }),
}, (t) => [
  index("care_plan_preview_calls_user_idx").on(t.userId, t.startedAt),
  index("care_plan_preview_calls_lease_idx").on(t.leaseUntil),
]);