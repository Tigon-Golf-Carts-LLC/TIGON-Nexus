ALTER TABLE nexus_google_accounts ADD COLUMN IF NOT EXISTS retention_days integer NOT NULL DEFAULT 0;
ALTER TABLE nexus_google_proposals ADD COLUMN IF NOT EXISTS content_deleted_at timestamptz;
CREATE INDEX IF NOT EXISTS nexus_google_proposals_retention_idx ON nexus_google_proposals(created_at, user_id);
