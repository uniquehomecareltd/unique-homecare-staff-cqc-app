import { db } from "@workspace/db";
import { sql } from "drizzle-orm";

export async function migrateCarePlanPreviews(connection?: Pick<typeof db, "execute">): Promise<void> {
  if (!connection) {
    await db.transaction(tx => migrateCarePlanPreviews(tx));
    return;
  }
  // Autoscale instances can start together. IF NOT EXISTS alone does not
  // serialize PostgreSQL's catalog inserts when both see an absent table.
  await connection.execute(sql`SELECT pg_advisory_xact_lock(hashtext('care_plan_previews_schema'))`);
  await connection.execute(sql`
    CREATE TABLE IF NOT EXISTS care_plan_previews (
      id uuid PRIMARY KEY,
      client_id integer NOT NULL REFERENCES care_clients(id) ON DELETE CASCADE,
      plan_id integer NOT NULL REFERENCES care_client_plans(id) ON DELETE CASCADE,
      user_id varchar NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      question text NOT NULL, fingerprint text NOT NULL,
      status text NOT NULL DEFAULT 'pending',
      outputs jsonb NOT NULL DEFAULT '[]'::jsonb,
      total_steps integer NOT NULL,
      lease_token uuid, lease_until timestamptz, diagnostic text,
      created_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  await connection.execute(sql`CREATE INDEX IF NOT EXISTS care_plan_previews_owner_idx ON care_plan_previews(user_id, client_id, plan_id)`);
  await connection.execute(sql`
    CREATE TABLE IF NOT EXISTS care_plan_preview_calls (
      token uuid PRIMARY KEY, user_id varchar NOT NULL, preview_id uuid NOT NULL,
      step integer NOT NULL, started_at timestamptz NOT NULL DEFAULT now(),
      lease_until timestamptz NOT NULL, released_at timestamptz
    )
  `);
  await connection.execute(sql`CREATE INDEX IF NOT EXISTS care_plan_preview_calls_user_idx ON care_plan_preview_calls(user_id, started_at)`);
  await connection.execute(sql`CREATE INDEX IF NOT EXISTS care_plan_preview_calls_lease_idx ON care_plan_preview_calls(lease_until)`);
  // Conservatively include calls claimed by the pre-admission deployment.
  await connection.execute(sql`
    INSERT INTO care_plan_preview_calls (token, user_id, preview_id, step, lease_until)
    SELECT lease_token, user_id, id, jsonb_array_length(outputs), COALESCE(lease_until, now())
    FROM care_plan_previews WHERE status = 'running' AND lease_token IS NOT NULL
    ON CONFLICT (token) DO NOTHING
  `);
}