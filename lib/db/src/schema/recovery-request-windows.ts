import { index, integer, pgTable, timestamp, varchar } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";

export const recoveryRequestWindowsTable = pgTable("recovery_request_windows", {
  key: varchar("key", { length: 64 }).primaryKey(),
  count: integer("count").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
}, (table) => [index("recovery_request_windows_expiry_idx").on(table.expiresAt)]);

export const insertRecoveryRequestWindowSchema = createInsertSchema(recoveryRequestWindowsTable);
export type RecoveryRequestWindow = typeof recoveryRequestWindowsTable.$inferSelect;
export type InsertRecoveryRequestWindow = typeof recoveryRequestWindowsTable.$inferInsert;