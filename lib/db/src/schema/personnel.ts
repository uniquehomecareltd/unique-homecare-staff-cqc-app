import { boolean, date, integer, jsonb, pgTable, primaryKey, serial, text, timestamp, uniqueIndex, varchar } from "drizzle-orm/pg-core";
import { usersTable } from "./auth";

export type PersonnelApplication = {
  phone: string; address: string; qualifications: string; experience: string;
  employmentHistory: string; gapExplanation: string; referees: string; declaration: boolean;
};
export type PersonnelHistory = {
  at: string; action: string; actor: string; notes: string; snapshot?: PersonnelApplication;
};
export type PersonnelFormField = {
  key: string; label: string; kind: "text" | "textarea" | "date" | "email" | "tel" | "select";
  required: boolean; hint: string; options: string[];
};
export type PersonnelFormTemplate = {
  category: string; version: number; title: string; description: string; fields: PersonnelFormField[];
};
export type PersonnelFormEntry = {
  template: PersonnelFormTemplate; answers: Record<string, string>; declaration: boolean;
  submittedAt: string | null; policyVersion: string; instructions: string;
};
/**
 * Organisation-added questions for a built-in HR form. Each applied change is a new immutable
 * version row; the effective form is the built-in questions followed by the latest row's questions.
 */
export const personnelFormVersionsTable = pgTable("personnel_form_versions", {
  category: text("category").notNull(),
  version: integer("version").notNull(),
  customFields: jsonb("custom_fields").$type<PersonnelFormField[]>().notNull(),
  nextKey: integer("next_key").notNull(),
  createdBy: varchar("created_by").references(() => usersTable.id),
  createdByName: text("created_by_name").notNull().default(""),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, t => [primaryKey({ columns: [t.category, t.version] })]);
export const personnelTable = pgTable("personnel", {
  id: serial("id").primaryKey(),
  requestId: text("request_id").notNull().unique(),
  userId: varchar("user_id").unique().references(() => usersTable.id),
  name: text("name").notNull(), email: text("email").notNull(),
  roleApplied: text("role_applied").notNull(),
  stage: text("stage").notNull().default("invited"),
  revision: integer("revision").notNull().default(0),
  application: jsonb("application").$type<PersonnelApplication>(),
  history: jsonb("history").$type<PersonnelHistory[]>().notNull().default([]),
  interviewNotes: text("interview_notes").notNull().default(""),
  referenceRequirement: integer("reference_requirement").notNull().default(2),
  referencePolicy: text("reference_policy").notNull().default("Organisation policy: two suitable references, including relevant recent care employment where applicable. Manager must assess applicability."),
  retentionUntil: date("retention_until", { mode: "string" }),
  accessHash: text("access_hash").unique(),
  accessExpiresAt: timestamp("access_expires_at", { withTimezone: true }),
});
export const personnelReferencesTable = pgTable("personnel_references", {
  id: serial("id").primaryKey(),
  requestId: text("request_id").notNull().unique(),
  personId: integer("person_id").notNull().references(() => personnelTable.id),
  name: text("name").notNull(), email: text("email").notNull(),
  relationship: text("relationship").notNull(),
  status: text("status").notNull().default("requested"),
  accessHash: text("access_hash").unique(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  response: jsonb("response").$type<{ employmentDates: string; role: string; reasonForLeaving: string; comments: string; declaration: boolean }>(),
  verifiedBy: varchar("verified_by").references(() => usersTable.id),
  verifiedAt: timestamp("verified_at", { withTimezone: true }),
  verificationNotes: text("verification_notes").notNull().default(""),
});
export const personnelItemsTable = pgTable("personnel_items", {
  id: serial("id").primaryKey(),
  requestId: text("request_id").notNull().unique(),
  personId: integer("person_id").notNull().references(() => personnelTable.id),
  title: text("title").notNull(), category: text("category").notNull(),
  phase: text("phase").notNull().default("recruitment"),
  status: text("status").notNull().default("requested"),
  revision: integer("revision").notNull().default(0),
  instructions: text("instructions").notNull().default(""),
  responseText: text("response_text").notNull().default(""),
  formDraft: jsonb("form_draft").$type<PersonnelFormEntry>(),
  formSubmissions: jsonb("form_submissions").$type<PersonnelFormEntry[]>().notNull().default([]),
  policyVersion: text("policy_version").notNull().default(""),
  acknowledgedVersion: text("acknowledged_version").notNull().default(""),
  verifiedBy: varchar("verified_by").references(() => usersTable.id),
  verifiedAt: timestamp("verified_at", { withTimezone: true }),
  expiryDate: date("expiry_date", { mode: "string" }),
  retentionUntil: date("retention_until", { mode: "string" }),
  retentionReason: text("retention_reason").notNull().default(""),
  archived: boolean("archived").notNull().default(false),
  history: jsonb("history").$type<PersonnelHistory[]>().notNull().default([]),
});
export const personnelDocumentsTable = pgTable("personnel_documents", {
  id: text("id").primaryKey(),
  itemId: integer("item_id").notNull().references(() => personnelItemsTable.id),
  fileName: text("file_name").notNull(),
  contentType: text("content_type").notNull(),
  size: integer("size").notNull(),
  generation: text("generation"),
  scanToken: text("scan_token"),
  scanStartedAt: timestamp("scan_started_at", { withTimezone: true }),
  status: text("status").notNull().default("pending"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});
export type PersonnelSigningStatus = "awaiting_staff" | "awaiting_manager" | "completed" | "withdrawn";
export type PersonnelSigningAction = "staff_signed" | "manager_countersigned";
export const personnelSigningRequestsTable = pgTable("personnel_signing_requests", {
  id: serial("id").primaryKey(),
  requestId: text("request_id").notNull().unique(),
  personId: integer("person_id").notNull().references(() => personnelTable.id),
  itemId: integer("item_id").notNull().references(() => personnelItemsTable.id),
  documentId: text("document_id").notNull().references(() => personnelDocumentsTable.id, { onDelete: "restrict" }),
  documentFileName: text("document_file_name").notNull(),
  documentSize: integer("document_size").notNull(),
  documentGeneration: text("document_generation").notNull(),
  documentSha256: text("document_sha256").notNull(),
  mode: text("mode").$type<"acknowledgement" | "agreement">().notNull(),
  requireManagerCountersign: boolean("require_manager_countersign").notNull().default(false),
  consentText: text("consent_text").notNull(),
  managerConsentText: text("manager_consent_text").notNull(),
  status: text("status").$type<PersonnelSigningStatus>().notNull().default("awaiting_staff"),
  revision: integer("revision").notNull().default(0),
  assignedBy: varchar("assigned_by").notNull().references(() => usersTable.id),
  assignedByName: text("assigned_by_name").notNull(),
  assignedAt: timestamp("assigned_at", { withTimezone: true }).notNull().defaultNow(),
  withdrawnBy: varchar("withdrawn_by").references(() => usersTable.id),
  withdrawnByName: text("withdrawn_by_name"),
  withdrawnAt: timestamp("withdrawn_at", { withTimezone: true }),
  withdrawalReason: text("withdrawal_reason").notNull().default(""),
});
export const personnelSigningEventsTable = pgTable("personnel_signing_events", {
  id: serial("id").primaryKey(),
  requestId: integer("request_id").notNull().references(() => personnelSigningRequestsTable.id),
  action: text("action").$type<PersonnelSigningAction>().notNull(),
  signerUserId: varchar("signer_user_id").notNull().references(() => usersTable.id),
  signerName: text("signer_name").notNull(),
  signerRole: text("signer_role").notNull(),
  typedName: text("typed_name").notNull(),
  consentText: text("consent_text").notNull(),
  signedAt: timestamp("signed_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex("personnel_signing_request_action_unique").on(t.requestId, t.action)]);
export const personnelCommandsTable = pgTable("personnel_commands", {
  id: text("id").primaryKey(),
  actor: text("actor").notNull(),
  payloadHash: text("payload_hash").notNull(),
});
