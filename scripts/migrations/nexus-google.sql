-- Personal accounts are deliberately separate from organization-wide connections.
CREATE TABLE IF NOT EXISTS nexus_google_accounts (
  user_id integer PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  generation uuid NOT NULL,
  google_sub text NOT NULL,
  account_email text NOT NULL,
  access_token_encrypted text NOT NULL,
  refresh_token_encrypted text,
  expires_at timestamptz NOT NULL,
  scopes text NOT NULL,
  email_enabled boolean NOT NULL DEFAULT true,
  calendar_enabled boolean NOT NULL DEFAULT true,
  calendar_id text NOT NULL DEFAULT 'primary',
  time_zone text NOT NULL DEFAULT 'UTC'
);
CREATE TABLE IF NOT EXISTS nexus_google_oauth (
  state_hash text PRIMARY KEY,
  user_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  verifier_encrypted text NOT NULL,
  redirect_uri text NOT NULL,
  expires_at timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS nexus_google_proposals (
  id uuid PRIMARY KEY,
  user_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  generation uuid NOT NULL,
  kind text NOT NULL,
  status text NOT NULL DEFAULT 'pending',
  before_encrypted text NOT NULL,
  after_encrypted text NOT NULL,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  source_url text
);
CREATE INDEX IF NOT EXISTS nexus_google_proposals_user_idx ON nexus_google_proposals(user_id);
