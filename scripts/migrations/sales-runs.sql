CREATE TABLE IF NOT EXISTS sales_runs (
  id uuid PRIMARY KEY,
  user_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  website_id integer REFERENCES websites(id) ON DELETE SET NULL,
  mode text NOT NULL,
  provider text NOT NULL,
  target text NOT NULL,
  context text NOT NULL,
  url text,
  status text NOT NULL DEFAULT 'running',
  progress text NOT NULL DEFAULT 'Starting',
  report text,
  error text,
  evidence jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS sales_runs_user_created_idx ON sales_runs(user_id, created_at);
