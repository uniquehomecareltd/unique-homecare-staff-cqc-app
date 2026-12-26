ALTER TABLE client_document_drafts ADD COLUMN IF NOT EXISTS completed_passes integer NOT NULL DEFAULT 0;
ALTER TABLE client_document_drafts ADD COLUMN IF NOT EXISTS total_passes integer NOT NULL DEFAULT 0;
ALTER TABLE client_document_drafts ADD COLUMN IF NOT EXISTS pass_attempts integer NOT NULL DEFAULT 0;
ALTER TABLE client_document_drafts ADD COLUMN IF NOT EXISTS intermediate jsonb NOT NULL DEFAULT '[]'::jsonb;