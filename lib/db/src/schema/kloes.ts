import { pgTable, text, serial, integer, timestamp } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

export const kloesTable = pgTable("kloes", {
  id: serial("id").primaryKey(),
  domainId: integer("domain_id").notNull(),
  code: text("code").notNull(),
  question: text("question").notNull(),
  rating: text("rating"),
  notes: text("notes"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
});

export const insertKloeSchema = createInsertSchema(kloesTable).omit({ id: true, createdAt: true, updatedAt: true });
export type InsertKloe = z.infer<typeof insertKloeSchema>;
export type Kloe = typeof kloesTable.$inferSelect;
