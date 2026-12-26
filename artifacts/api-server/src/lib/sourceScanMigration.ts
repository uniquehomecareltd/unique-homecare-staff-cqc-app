import { db } from "@workspace/db";
import { sql } from "drizzle-orm";

// Called before the HTTP listener opens. Legacy originals must be quarantined,
// never grandfathered into clean status. Accept a transaction for upgrade tests.
export async function migrateSourceScanColumns(connection: Pick<typeof db, "execute"> = db) {
  await connection.execute(sql`
    ALTER TABLE client_source_documents
      ADD COLUMN IF NOT EXISTS scan_status text NOT NULL DEFAULT 'pending',
      ADD COLUMN IF NOT EXISTS scanned_at timestamptz,
      ADD COLUMN IF NOT EXISTS scan_started_at timestamptz,
      ADD COLUMN IF NOT EXISTS scan_token uuid
  `);
  await connection.execute(sql`
    DO $$ BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'client_source_documents_scan_status_check'
          AND conrelid = 'client_source_documents'::regclass
      ) THEN
        ALTER TABLE client_source_documents
          ADD CONSTRAINT client_source_documents_scan_status_check
          CHECK (scan_status IN ('pending', 'clean', 'rejected', 'error'));
      END IF;
    END $$
  `);
}

// Care plans from before malware screening must not be available for download
// or AI drafting merely because they have extracted text. Called before listen.
export async function migrateCarePlanScanColumns(connection: Pick<typeof db, "execute"> = db) {
  await connection.execute(sql`
    ALTER TABLE care_client_plans
      ADD COLUMN IF NOT EXISTS malware_status text NOT NULL DEFAULT 'pending',
      ADD COLUMN IF NOT EXISTS malware_scanned_at timestamptz,
      ADD COLUMN IF NOT EXISTS malware_scan_started_at timestamptz,
      ADD COLUMN IF NOT EXISTS malware_scan_token uuid
  `);
  await connection.execute(sql`
    DO $$ BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'care_plan_malware_status_check'
          AND conrelid = 'care_client_plans'::regclass
      ) THEN
        ALTER TABLE care_client_plans
          ADD CONSTRAINT care_plan_malware_status_check
          CHECK (malware_status IN ('pending', 'clean', 'rejected', 'error'));
      END IF;
    END $$
  `);
}