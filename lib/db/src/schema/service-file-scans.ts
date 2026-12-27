import { integer, pgTable, text, timestamp } from "drizzle-orm/pg-core";

export const serviceFileScansTable = pgTable("service_file_scans", {
  ref: text("ref").primaryKey(),
  metadataHash: text("metadata_hash").notNull(),
  status: text("status").notNull().default("pending"),
  text: text("text"),
  error: text("error"),
  scanToken: text("scan_token"),
  scanStartedAt: timestamp("scan_started_at", { withTimezone: true }),
  bytes: integer("bytes"),
  objectGeneration: text("object_generation"),
});