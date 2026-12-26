BEGIN;
SELECT pg_advisory_xact_lock(hashtext('service_reviews_schema'));
ALTER TABLE service_reviews ADD COLUMN IF NOT EXISTS retry_available_at timestamptz;
UPDATE service_reviews SET retry_available_at =
  GREATEST(CURRENT_TIMESTAMP, COALESCE(lease_until, CURRENT_TIMESTAMP)) + interval '10 minutes'
WHERE step_attempts >= 3 AND retry_available_at IS NULL;
COMMIT;