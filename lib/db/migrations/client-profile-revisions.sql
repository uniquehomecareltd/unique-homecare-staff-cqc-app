-- Additive schema for profile history. Earlier historical versions cannot be
-- reconstructed: the API records an unknown-actor baseline on first access.
CREATE TABLE IF NOT EXISTS client_profile_revisions (
  client_id uuid NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  version integer NOT NULL,
  actor_id varchar,
  actor_name text,
  created_at timestamptz NOT NULL DEFAULT now(),
  action text NOT NULL,
  restored_from_version integer,
  snapshot jsonb NOT NULL,
  PRIMARY KEY (client_id, version),
  CONSTRAINT client_profile_revisions_version_check CHECK (version >= 1),
  CONSTRAINT client_profile_revisions_action_check CHECK (action IN ('baseline', 'create', 'update', 'restore'))
);