-- Additive migration for private care-plan records. Safe to run again.
CREATE TABLE IF NOT EXISTS care_clients (
  id serial PRIMARY KEY,
  reference varchar(80) NOT NULL UNIQUE,
  name varchar(160) NOT NULL,
  care_needs text NOT NULL DEFAULT '',
  preferences text NOT NULL DEFAULT '',
  communication_consent text NOT NULL DEFAULT '',
  mobility text NOT NULL DEFAULT '',
  personal_care text NOT NULL DEFAULT '',
  nutrition text NOT NULL DEFAULT '',
  medication_support text NOT NULL DEFAULT '',
  risks_instructions text NOT NULL DEFAULT '',
  review_date date,
  archived_at timestamptz,
  archived_by varchar,
  archived_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE care_clients
  ADD COLUMN IF NOT EXISTS archived_at timestamptz,
  ADD COLUMN IF NOT EXISTS archived_by varchar,
  ADD COLUMN IF NOT EXISTS archived_reason text;

CREATE TABLE IF NOT EXISTS care_client_assignments (
  client_id integer NOT NULL REFERENCES care_clients(id) ON DELETE CASCADE,
  staff_id varchar NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (client_id, staff_id)
);
CREATE INDEX IF NOT EXISTS care_assignment_staff_idx ON care_client_assignments(staff_id);

CREATE TABLE IF NOT EXISTS care_client_plans (
  id serial PRIMARY KEY,
  client_id integer NOT NULL REFERENCES care_clients(id) ON DELETE CASCADE,
  file_name varchar(255) NOT NULL,
  file_size integer NOT NULL,
  content_type varchar(120) NOT NULL,
  object_key varchar(100) NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  extracted_text text NOT NULL,
  plan_date date,
  malware_status text NOT NULL DEFAULT 'pending',
  malware_scanned_at timestamptz,
  malware_scan_started_at timestamptz,
  malware_scan_token uuid,
  uploaded_at timestamptz NOT NULL DEFAULT now()
);
-- Pre-scan versions remain quarantined, never silently upgraded to clean.
ALTER TABLE care_client_plans
  ADD COLUMN IF NOT EXISTS malware_status text NOT NULL DEFAULT 'pending',
  ADD COLUMN IF NOT EXISTS malware_scanned_at timestamptz,
  ADD COLUMN IF NOT EXISTS malware_scan_started_at timestamptz,
  ADD COLUMN IF NOT EXISTS malware_scan_token uuid;
DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'care_plan_malware_status_check'
      AND conrelid = 'care_client_plans'::regclass
  ) THEN
    ALTER TABLE care_client_plans ADD CONSTRAINT care_plan_malware_status_check
      CHECK (malware_status IN ('pending', 'clean', 'rejected', 'error'));
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS care_plan_client_idx ON care_client_plans(client_id);