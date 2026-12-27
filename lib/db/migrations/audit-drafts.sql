BEGIN;
SELECT pg_advisory_xact_lock(hashtext('audit_drafts_schema'));
ALTER TABLE audits
  ALTER COLUMN audit_date DROP NOT NULL,
  ADD COLUMN IF NOT EXISTS record_kind text NOT NULL DEFAULT 'inspection',
  ADD COLUMN IF NOT EXISTS provenance jsonb;
ALTER TABLE audit_findings
  ADD COLUMN IF NOT EXISTS ai_suggestion boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS source_citations jsonb NOT NULL DEFAULT '[]'::jsonb;
CREATE TABLE IF NOT EXISTS audit_draft_settings (
  id integer PRIMARY KEY DEFAULT 1, enabled boolean NOT NULL DEFAULT false,
  version integer NOT NULL DEFAULT 0, acknowledged_by text
);
CREATE TABLE IF NOT EXISTS audit_drafts (
  id serial PRIMARY KEY, review_key text NOT NULL UNIQUE,
  status text NOT NULL DEFAULT 'draft', revision integer NOT NULL DEFAULT 0,
  title text NOT NULL, notes text NOT NULL, findings jsonb NOT NULL,
  provenance jsonb NOT NULL, audit_id integer, decided_by text, decided_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
COMMIT;