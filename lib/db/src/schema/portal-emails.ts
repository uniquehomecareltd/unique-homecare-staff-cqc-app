import { index, integer, pgTable, text, timestamp, varchar } from "drizzle-orm/pg-core";
import { usersTable } from "./auth";

// Manager-approved portal emails. The id is the client request id, so a retried
// request can never create a second message. Message text never contains
// health answers, confidential reference content or link tokens: private links
// are rebuilt from the delivery id at send time and only their hash is stored.
export const portalEmailDeliveriesTable = pgTable("portal_email_deliveries", {
  id: text("id").primaryKey(),
  actorId: varchar("actor_id").notNull().references(() => usersTable.id),
  kind: text("kind").notNull(),
  targetId: integer("target_id").notNull(),
  recipientName: text("recipient_name").notNull(),
  recipientEmail: text("recipient_email").notNull(),
  subject: text("subject").notNull(),
  messageText: text("message_text").notNull(),
  previewDigest: text("preview_digest").notNull(),
  linkHash: text("link_hash"),
  status: text("status").notNull().default("sending"),
  attempts: integer("attempts").notNull().default(1),
  providerStatus: integer("provider_status"),
  providerMessageId: text("provider_message_id"),
  detail: text("detail").notNull().default(""),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, table => [index("portal_email_target_idx").on(table.kind, table.targetId)]);
