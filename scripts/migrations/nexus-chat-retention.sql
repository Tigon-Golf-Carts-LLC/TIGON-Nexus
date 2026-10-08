CREATE TABLE IF NOT EXISTS nexus_chat_retention (
  user_id integer PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  retention_days integer NOT NULL DEFAULT 0 CHECK (retention_days IN (0,7,30,90))
);
CREATE INDEX IF NOT EXISTS nexus_conversations_retention_idx ON nexus_conversations(updated_at,user_id);
