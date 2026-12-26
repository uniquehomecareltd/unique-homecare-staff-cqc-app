import { db } from "@workspace/db";
import { sql } from "drizzle-orm";

// Existing profiles remain opted out; safe against repeated startup/deploys.
export async function migrateClientCrossChecks(connection: Pick<typeof db, "execute"> = db): Promise<void> {
  await connection.execute(sql`
    CREATE TABLE IF NOT EXISTS client_cross_checks (
      profile_id uuid PRIMARY KEY REFERENCES clients(id) ON DELETE CASCADE,
      enabled integer NOT NULL DEFAULT 0,
      acknowledged_at timestamptz,
      acknowledged_by varchar REFERENCES users(id) ON DELETE SET NULL,
      version integer NOT NULL DEFAULT 1,
      source_ids jsonb NOT NULL DEFAULT '{"feedback":[],"spotChecks":[],"audits":[]}'::jsonb,
      status text NOT NULL DEFAULT 'pending',
      fingerprint text,
      findings jsonb NOT NULL DEFAULT '[]'::jsonb,
      error text,
      analysed_at timestamptz,
      model text,
      profile_version integer,
      lease_token uuid,
      lease_until timestamptz
    )
  `);
  await connection.execute(sql`
    ALTER TABLE client_cross_checks ADD COLUMN IF NOT EXISTS consent_version integer NOT NULL DEFAULT 1
  `);
  await connection.execute(sql`
    ALTER TABLE client_source_documents ADD COLUMN IF NOT EXISTS extracted_text text
  `);
  await connection.execute(sql`
    ALTER TABLE client_source_documents ADD COLUMN IF NOT EXISTS extraction_error text
  `);
  await connection.execute(sql`
    ALTER TABLE care_client_plans ADD COLUMN IF NOT EXISTS scan_status text NOT NULL DEFAULT 'unverified'
  `);
  // KLOE criteria may also be changed by an import or maintenance script,
  // without passing through an HTTP route. PostgreSQL durably invalidates the
  // results; the next authenticated manager request reconciles pending rows.
  // Ratings and private KLOE notes are intentionally not comparison inputs.
  await connection.execute(sql`
    CREATE OR REPLACE FUNCTION invalidate_client_cross_checks_on_kloe_change()
    RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      UPDATE client_cross_checks
      SET status = 'pending', fingerprint = NULL, findings = '[]'::jsonb, profile_version = NULL,
        version = version + 1, lease_token = NULL, lease_until = NULL
      WHERE enabled = 1;
      RETURN COALESCE(NEW, OLD);
    END
    $$
  `);
  // PostgreSQL does not search pg_temp for unqualified function names in a
  // CREATE TRIGGER statement. Qualify the schema used by the actual startup
  // connection (also permits connection-local legacy-upgrade tests).
  const schemaResult = await connection.execute(sql`SELECT current_schema() AS schema_name`);
  const schemaName = String(schemaResult.rows[0]?.schema_name ?? "");
  if (!/^[a-z_][a-z0-9_]*$/i.test(schemaName)) throw new Error("Invalid database schema for cross-check migration.");
  const functionName = sql.raw(`"${schemaName}"."invalidate_client_cross_checks_on_kloe_change"`);
  await connection.execute(sql`
    DROP TRIGGER IF EXISTS client_cross_checks_question_change ON kloe_questions
  `);
  await connection.execute(sql`
    CREATE TRIGGER client_cross_checks_question_change
    AFTER INSERT OR DELETE OR UPDATE OF question_text, help_text, kloe_id ON kloe_questions
    FOR EACH ROW EXECUTE FUNCTION ${functionName}()
  `);
  await connection.execute(sql`
    DROP TRIGGER IF EXISTS client_cross_checks_kloe_change ON kloes
  `);
  await connection.execute(sql`
    CREATE TRIGGER client_cross_checks_kloe_change
    AFTER INSERT OR DELETE OR UPDATE OF code, question ON kloes
    FOR EACH ROW EXECUTE FUNCTION ${functionName}()
  `);
}