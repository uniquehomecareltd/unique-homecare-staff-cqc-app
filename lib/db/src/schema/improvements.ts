import { sql } from "drizzle-orm";
import { boolean, check, date, integer, pgTable, serial, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { evidenceTable } from "./evidence";
import { kloesTable } from "./kloes";

export const improvementsTable = pgTable(
  "improvements",
  {
    id: serial("id").primaryKey(),
    identifiedDate: date("identified_date", { mode: "string" }).notNull(),
    title: text("title").notNull(),
    source: text("source").notNull(),
    learning: text("learning"),
    actionTaken: text("action_taken"),
    peopleInvolved: text("people_involved"),
    responsiblePerson: text("responsible_person"),
    targetReviewDate: date("target_review_date", { mode: "string" }),
    impact: text("impact").notNull(),
    impactMeasure: text("impact_measure"),
    reviewResult: text("review_result"),
    learningShared: text("learning_shared"),
    status: text("status").notNull().default("Open"),
    kloeId: integer("kloe_id").references(() => kloesTable.id, { onDelete: "set null" }),
    staffLed: boolean("staff_led").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
  },
  (table) => [
    check("improvements_status_check", sql`${table.status} in ('Open', 'Monitoring', 'Completed')`),
    check(
      "improvements_source_check",
      sql`${table.source} in ('Audit', 'Complaint', 'Incident', 'Supervision', 'Client feedback', 'Relative feedback', 'Staff suggestion', 'Research / best practice', 'CQC learning', 'Safeguarding', 'Other')`,
    ),
  ],
);

export const improvementEvidenceLinksTable = pgTable(
  "improvement_evidence_links",
  {
    id: serial("id").primaryKey(),
    improvementId: integer("improvement_id")
      .notNull()
      .references(() => improvementsTable.id, { onDelete: "cascade" }),
    evidenceId: integer("evidence_id")
      .notNull()
      .references(() => evidenceTable.id, { onDelete: "cascade" }),
  },
  (table) => [
    uniqueIndex("improvement_evidence_links_unique").on(table.improvementId, table.evidenceId),
  ],
);

export const insertImprovementSchema = createInsertSchema(improvementsTable).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export type InsertImprovement = z.infer<typeof insertImprovementSchema>;
export type Improvement = typeof improvementsTable.$inferSelect;