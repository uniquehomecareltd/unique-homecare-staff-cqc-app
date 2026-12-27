import { db } from "@workspace/db";
import { sql } from "drizzle-orm";

export async function migrateServiceReviews(connection?: Pick<typeof db, "execute">): Promise<void> {
  if (!connection) {
    await db.transaction(tx => migrateServiceReviews(tx));
    return;
  }
  await connection.execute(sql`SELECT pg_advisory_xact_lock(hashtext('service_reviews_schema'))`);
  await connection.execute(sql`
    CREATE TABLE IF NOT EXISTS service_reviews (
      id integer PRIMARY KEY DEFAULT 1, enabled integer NOT NULL DEFAULT 0,
      consent_version integer NOT NULL DEFAULT 0, acknowledged_by text, acknowledged_at timestamptz,
      version integer NOT NULL DEFAULT 0, status text NOT NULL DEFAULT 'off', error text,
      fingerprint text, cursor integer NOT NULL DEFAULT 0,
      intermediate jsonb NOT NULL DEFAULT '[]'::jsonb, findings jsonb NOT NULL DEFAULT '[]'::jsonb,
      included jsonb NOT NULL DEFAULT '[]'::jsonb, completed_at timestamptz,
      lease_token text, lease_until timestamptz
    )
  `);
  await connection.execute(sql`
    ALTER TABLE service_reviews
      ADD COLUMN IF NOT EXISTS synthesis_nodes jsonb,
      ADD COLUMN IF NOT EXISTS synthesis_passes integer NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS step_attempts integer NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS retry_available_at timestamptz
  `);
  // Existing exhausted reviews have no failure timestamp. Give them one bounded
  // cooldown on upgrade, without dropping checkpoints or moving it on restart.
  await connection.execute(sql`
    UPDATE service_reviews SET retry_available_at =
      GREATEST(CURRENT_TIMESTAMP, COALESCE(lease_until, CURRENT_TIMESTAMP)) + interval '10 minutes'
    WHERE step_attempts >= 3 AND retry_available_at IS NULL
  `);
}