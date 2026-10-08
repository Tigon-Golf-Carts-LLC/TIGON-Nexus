-- Additive and idempotent: do not alter quotas or accounting already present.
CREATE TABLE IF NOT EXISTS nexus_speech_quota (
  provider text PRIMARY KEY,
  monthly_characters integer NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS nexus_speech_usage (
  id uuid PRIMARY KEY,
  provider text NOT NULL,
  model text NOT NULL,
  requested_characters integer NOT NULL,
  counted_characters integer NOT NULL,
  result text NOT NULL,
  provider_usage jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS nexus_speech_usage_created_idx ON nexus_speech_usage (created_at);
