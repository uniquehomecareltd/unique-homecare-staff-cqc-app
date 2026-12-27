import { db } from "@workspace/db";
import { sql } from "drizzle-orm";

// Fail startup before serving draft requests if either fresh creation or an
// additive upgrade fails. Never reset existing consent, drafts or checkpoints.
export async function migrateClientDocumentDrafts(connection: Pick<typeof db, "execute"> = db) {
  await connection.execute(sql`
    CREATE TABLE IF NOT EXISTS client_document_drafts (
      profile_id uuid PRIMARY KEY REFERENCES clients(id) ON DELETE CASCADE,
      enabled integer NOT NULL DEFAULT 0,
      consent_version integer NOT NULL DEFAULT 0,
      acknowledged_at timestamptz,
      acknowledged_by varchar,
      version integer NOT NULL DEFAULT 1,
      status text NOT NULL DEFAULT 'pending',
      error text,
      fingerprint text,
      profile_version integer,
      source_refs jsonb NOT NULL DEFAULT '[]'::jsonb,
      suggestions jsonb NOT NULL DEFAULT '[]'::jsonb,
      flags jsonb NOT NULL DEFAULT '[]'::jsonb,
      generated_at timestamptz,
      lease_token uuid,
      lease_until timestamptz,
      CONSTRAINT client_document_drafts_status_check
        CHECK (status IN ('pending', 'running', 'ready', 'failed', 'rejected'))
    )
  `);
  await connection.execute(sql`
    ALTER TABLE client_document_drafts
      ADD COLUMN IF NOT EXISTS completed_passes integer NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS total_passes integer NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS pass_attempts integer NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS intermediate jsonb NOT NULL DEFAULT '[]'::jsonb
  `);
}