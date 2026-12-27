BEGIN;
SELECT pg_advisory_xact_lock(hashtext('service_reviews_schema'));
CREATE TABLE IF NOT EXISTS service_reviews (
  id integer PRIMARY KEY DEFAULT 1, enabled integer NOT NULL DEFAULT 0,
  consent_version integer NOT NULL DEFAULT 0, acknowledged_by text, acknowledged_at timestamptz,
  version integer NOT NULL DEFAULT 0, status text NOT NULL DEFAULT 'off', error text,
  fingerprint text, cursor integer NOT NULL DEFAULT 0,
  intermediate jsonb NOT NULL DEFAULT '[]'::jsonb, findings jsonb NOT NULL DEFAULT '[]'::jsonb,
  included jsonb NOT NULL DEFAULT '[]'::jsonb, completed_at timestamptz,
  lease_token text, lease_until timestamptz
);
ALTER TABLE service_reviews
  ADD COLUMN IF NOT EXISTS synthesis_nodes jsonb,
  ADD COLUMN IF NOT EXISTS synthesis_passes integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS step_attempts integer NOT NULL DEFAULT 0;
COMMIT;