-- Unlogged, because losing the counts in a crash does no harm, and this way counting a call never
-- waits for the disk.
CREATE UNLOGGED TABLE defect.rate_limits (
  key text PRIMARY KEY,
  calls integer NOT NULL,
  created_at timestamptz NOT NULL
);
CREATE INDEX rate_limits_created_at_idx ON defect.rate_limits (created_at);

CREATE UNLOGGED TABLE auth.rate_limit (
  id text PRIMARY KEY,
  key text NOT NULL UNIQUE,
  count integer NOT NULL,
  last_request bigint NOT NULL
);
