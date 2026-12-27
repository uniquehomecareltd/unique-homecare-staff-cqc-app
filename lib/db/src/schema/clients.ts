import { sql } from "drizzle-orm";
import { check, date, index, integer, jsonb, pgTable, primaryKey, serial, text, timestamp, uuid, varchar } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { usersTable } from "./auth";

export const clientsTable = pgTable("care_clients", {
  id: serial("id").primaryKey(),
  reference: varchar("reference", { length: 80 }).notNull().unique(),
  name: varchar("name", { length: 160 }).notNull(),
  careNeeds: text("care_needs").notNull().default(""),
  preferences: text("preferences").notNull().default(""),
  communicationConsent: text("communication_consent").notNull().default(""),
  mobility: text("mobility").notNull().default(""),
  personalCare: text("personal_care").notNull().default(""),
  nutrition: text("nutrition").notNull().default(""),
  medicationSupport: text("medication_support").notNull().default(""),
  risksInstructions: text("risks_instructions").notNull().default(""),
  reviewDate: date("review_date", { mode: "string" }),
  archivedAt: timestamp("archived_at", { withTimezone: true }),
  archivedBy: varchar("archived_by"),
  archivedReason: text("archived_reason"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
});

export const clientAssignmentsTable = pgTable("care_client_assignments", {
  clientId: integer("client_id").notNull().references(() => clientsTable.id, { onDelete: "cascade" }),
  staffId: varchar("staff_id").notNull().references(() => usersTable.id, { onDelete: "cascade" }),
}, (table) => [primaryKey({ columns: [table.clientId, table.staffId] }), index("care_assignment_staff_idx").on(table.staffId)]);

export const clientPlansTable = pgTable("care_client_plans", {
  id: serial("id").primaryKey(),
  clientId: integer("client_id").notNull().references(() => clientsTable.id, { onDelete: "cascade" }),
  fileName: varchar("file_name", { length: 255 }).notNull(),
  fileSize: integer("file_size").notNull(),
  contentType: varchar("content_type", { length: 120 }).notNull(),
  objectKey: varchar("object_key", { length: 100 }).notNull().unique().default(sql`gen_random_uuid()`),
  extractedText: text("extracted_text").notNull(),
  scanStatus: text("scan_status").$type<"unverified" | "clean">().notNull().default("unverified"),
  planDate: date("plan_date", { mode: "string" }),
  malwareStatus: text("malware_status").$type<"pending" | "clean" | "rejected" | "error" | "unscanned">().notNull().default("pending"),
  malwareScannedAt: timestamp("malware_scanned_at", { withTimezone: true }),
  malwareScanStartedAt: timestamp("malware_scan_started_at", { withTimezone: true }),
  malwareScanToken: uuid("malware_scan_token"),
  uploadedAt: timestamp("uploaded_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("care_plan_client_idx").on(table.clientId),
  check("care_plan_malware_status_check", sql`${table.malwareStatus} in ('pending', 'clean', 'rejected', 'error', 'unscanned')`),
]);

export const clientSectionKeys = [
  "atAGlance", "aboutMe", "carePlan", "dailyRoutines",
  "healthMedication", "risksSafeguarding", "contacts", "documentsReviews",
] as const;
export const careDetailKeys = [
  "careNeeds", "preferences", "communicationConsent", "mobility",
  "personalCare", "nutrition", "medicationSupport", "risksInstructions",
] as const;
export type ClientSections = Record<(typeof clientSectionKeys)[number], string>;
export const emptyClientSections = (): ClientSections => ({
  atAGlance: "", aboutMe: "", carePlan: "", dailyRoutines: "",
  healthMedication: "", risksSafeguarding: "", contacts: "", documentsReviews: "",
});

export const clientProfilesTable = pgTable("clients", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  preferredName: text("preferred_name"),
  dateOfBirth: date("date_of_birth", { mode: "string" }),
  status: text("status").notNull().default("draft"),
  sourceFilename: text("source_filename"),
  sections: jsonb("sections").$type<ClientSections>().notNull().default(emptyClientSections()),
  reviewNotes: text("review_notes").notNull().default(""),
  version: integer("version").notNull().default(1),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
}, (table) => [
  check("clients_status_check", sql`${table.status} in ('draft', 'reviewed', 'archived')`),
  check("clients_version_check", sql`${table.version} >= 1`),
]);
// A link is an explicit manager decision, never a name-based match. Deleting
// either record revokes sharing; profile revision snapshots remain unchanged.
export const clientProfileSharesTable = pgTable("client_profile_shares", {
  profileId: uuid("profile_id").primaryKey().references(() => clientProfilesTable.id, { onDelete: "cascade" }),
  careClientId: integer("care_client_id").notNull().unique().references(() => clientsTable.id, { onDelete: "cascade" }),
});
// Snapshots include exactly the public Client response at that version; no source
// document bytes or object keys are copied into revision history.
export const clientProfileRevisionsTable = pgTable("client_profile_revisions", {
  clientId: uuid("client_id").notNull().references(() => clientProfilesTable.id, { onDelete: "cascade" }),
  version: integer("version").notNull(),
  actorId: varchar("actor_id"),
  actorName: text("actor_name"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  action: text("action").notNull(),
  restoredFromVersion: integer("restored_from_version"),
  snapshot: jsonb("snapshot").$type<{
    id: string; name: string; preferredName: string | null; dateOfBirth: string | null;
    status: string; sourceFilename: string | null; sections: ClientSections;
    reviewNotes: string; version: number; createdAt: string; updatedAt: string;
  }>().notNull(),
}, (table) => [
  primaryKey({ columns: [table.clientId, table.version] }),
  check("client_profile_revisions_version_check", sql`${table.version} >= 1`),
  check("client_profile_revisions_action_check", sql`${table.action} in ('baseline', 'create', 'update', 'restore')`),
]);
export const clientSourceDocumentsTable = pgTable("client_source_documents", {
  id: uuid("id").primaryKey().defaultRandom(),
  clientId: uuid("client_id").notNull().references(() => clientProfilesTable.id, { onDelete: "cascade" }),
  fileName: varchar("file_name", { length: 255 }).notNull(),
  fileSize: integer("file_size").notNull(),
  contentType: varchar("content_type", { length: 120 }).notNull(),
  objectKey: uuid("object_key").notNull().unique(),
  scanStatus: text("scan_status").$type<"pending" | "clean" | "rejected" | "error">().notNull().default("pending"),
  scannedAt: timestamp("scanned_at", { withTimezone: true }),
  scanStartedAt: timestamp("scan_started_at", { withTimezone: true }),
  scanToken: uuid("scan_token"),
  extractedText: text("extracted_text"),
  extractionError: text("extraction_error"),
  uploadedAt: timestamp("uploaded_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("client_source_documents_client_idx").on(table.clientId),
  check("client_source_documents_scan_status_check", sql`${table.scanStatus} in ('pending', 'clean', 'rejected', 'error')`),
]);
// Unlinked objects are never served by any route. Persist keys before deleting
// records so object-storage outages cannot silently orphan originals.
export const clientSourceCleanupTable = pgTable("client_source_cleanup", {
  objectKey: uuid("object_key").primaryKey(),
  enqueuedAt: timestamp("enqueued_at", { withTimezone: true }).notNull().defaultNow(),
  attempts: integer("attempts").notNull().default(0),
  lastAttemptAt: timestamp("last_attempt_at", { withTimezone: true }),
});
export type DocumentDraftSuggestion = {
  section: (typeof clientSectionKeys)[number] | (typeof careDetailKeys)[number]; text: string; sourceRefs: string[];
};
export type DocumentDraftFlag = { kind: "missing" | "conflict" | "warning"; text: string; sourceRefs: string[] };
export const clientDocumentDraftsTable = pgTable("client_document_drafts", {
  profileId: uuid("profile_id").primaryKey().references(() => clientProfilesTable.id, { onDelete: "cascade" }),
  enabled: integer("enabled").notNull().default(0),
  consentVersion: integer("consent_version").notNull().default(0),
  acknowledgedAt: timestamp("acknowledged_at", { withTimezone: true }),
  acknowledgedBy: varchar("acknowledged_by"),
  version: integer("version").notNull().default(1),
  status: text("status").notNull().default("pending"),
  error: text("error"),
  fingerprint: text("fingerprint"),
  profileVersion: integer("profile_version"),
  sourceRefs: jsonb("source_refs").$type<{ ref: string; sha256: string }[]>().notNull().default([]),
  suggestions: jsonb("suggestions").$type<DocumentDraftSuggestion[]>().notNull().default([]),
  flags: jsonb("flags").$type<DocumentDraftFlag[]>().notNull().default([]),
  generatedAt: timestamp("generated_at", { withTimezone: true }),
  leaseToken: uuid("lease_token"),
  leaseUntil: timestamp("lease_until", { withTimezone: true }),
  completedPasses: integer("completed_passes").notNull().default(0),
  totalPasses: integer("total_passes").notNull().default(0),
  passAttempts: integer("pass_attempts").notNull().default(0),
  intermediate: jsonb("intermediate").$type<{
    ref: string; part: number;
    result: { suggestions: DocumentDraftSuggestion[]; flags: DocumentDraftFlag[] };
    stage?: number; firstPart?: number; lastPart?: number;
  }[]>().notNull().default([]),
}, (table) => [
  check("client_document_drafts_status_check", sql`${table.status} in ('pending', 'running', 'ready', 'failed', 'rejected')`),
]);
export const insertClientSchema = createInsertSchema(clientProfilesTable).omit({
  id: true, version: true, createdAt: true, updatedAt: true,
});
export type InsertClient = z.infer<typeof insertClientSchema>;
export type Client = typeof clientProfilesTable.$inferSelect;
