-- Apply once with psql -v ON_ERROR_STOP=1 "$DATABASE_URL" -f lib/db/migrations/clients.sql.
-- Additive only: never use drizzle-kit push-force against existing client data.
CREATE TABLE IF NOT EXISTS clients (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  preferred_name text,
  date_of_birth date,
  status text NOT NULL DEFAULT 'draft',
  source_filename text,
  sections jsonb NOT NULL DEFAULT '{"atAGlance":"","aboutMe":"","carePlan":"","dailyRoutines":"","healthMedication":"","risksSafeguarding":"","contacts":"","documentsReviews":""}'::jsonb,
  review_notes text NOT NULL DEFAULT '',
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT clients_status_check CHECK (status IN ('draft', 'reviewed', 'archived')),
  CONSTRAINT clients_version_check CHECK (version >= 1)
);
CREATE TABLE IF NOT EXISTS client_source_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  file_name varchar(255) NOT NULL,
  file_size integer NOT NULL,
  content_type varchar(120) NOT NULL,
  object_key uuid NOT NULL UNIQUE,
  scan_status text NOT NULL DEFAULT 'pending',
  scanned_at timestamptz,
  scan_started_at timestamptz,
  scan_token uuid,
  uploaded_at timestamptz NOT NULL DEFAULT now()
);
-- Upgrade installations that retained originals before scanning was introduced.
ALTER TABLE client_source_documents
  ADD COLUMN IF NOT EXISTS scan_status text NOT NULL DEFAULT 'pending',
  ADD COLUMN IF NOT EXISTS scanned_at timestamptz,
  ADD COLUMN IF NOT EXISTS scan_started_at timestamptz,
  ADD COLUMN IF NOT EXISTS scan_token uuid;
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
END $$;
CREATE INDEX IF NOT EXISTS client_source_documents_client_idx ON client_source_documents(client_id);
CREATE TABLE IF NOT EXISTS client_source_cleanup (
  object_key uuid PRIMARY KEY,
  enqueued_at timestamptz NOT NULL DEFAULT now(),
  attempts integer NOT NULL DEFAULT 0,
  last_attempt_at timestamptz
);