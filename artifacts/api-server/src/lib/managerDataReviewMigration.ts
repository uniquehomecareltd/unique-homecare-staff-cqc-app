import { db } from "@workspace/db";
import { sql } from "drizzle-orm";

export async function migrateManagerDataReviews(connection: Pick<typeof db, "execute"> = db) {
  await connection.execute(sql`
    CREATE TABLE IF NOT EXISTS manager_data_reviews (
      id serial PRIMARY KEY,
      record_type text NOT NULL CHECK (record_type IN ('action', 'evidence', 'audit', 'responsive_care')),
      record_id integer NOT NULL,
      decision text NOT NULL CHECK (decision IN ('confirmed_real', 'archived', 'misfiled_hr')),
      note text,
      decided_by_id varchar,
      decided_by_name text NOT NULL,
      decided_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  await connection.execute(sql`
    CREATE UNIQUE INDEX IF NOT EXISTS manager_data_reviews_record_unique
      ON manager_data_reviews (record_type, record_id)
  `);
  // Idempotently widen the decision CHECK constraint on existing side tables to include misfiled_hr.
  await connection.execute(sql`
    ALTER TABLE manager_data_reviews
      DROP CONSTRAINT IF EXISTS manager_data_reviews_decision_check
  `);
  await connection.execute(sql`
    ALTER TABLE manager_data_reviews
      ADD CONSTRAINT manager_data_reviews_decision_check
      CHECK (decision IN ('confirmed_real', 'archived', 'misfiled_hr'))
  `);
}
