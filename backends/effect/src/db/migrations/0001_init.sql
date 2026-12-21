CREATE SCHEMA IF NOT EXISTS auth;
CREATE SCHEMA IF NOT EXISTS dstack;

-- App tables live in public. The default search path starts with "$user", so a role named
-- dstack would otherwise create and read them in the dstack schema.
DO $$ BEGIN
  EXECUTE format('ALTER DATABASE %I SET search_path = public', current_database());
END $$;

CREATE TABLE auth."user" (
  id text PRIMARY KEY,
  name text NOT NULL,
  email text NOT NULL UNIQUE,
  email_verified boolean NOT NULL,
  image text,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL
);

CREATE TABLE auth.session (
  id text PRIMARY KEY,
  expires_at timestamptz NOT NULL,
  token text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  ip_address text,
  user_agent text,
  user_id text NOT NULL REFERENCES auth."user"(id) ON DELETE CASCADE
);

CREATE TABLE auth.account (
  id text PRIMARY KEY,
  account_id text NOT NULL,
  provider_id text NOT NULL,
  user_id text NOT NULL REFERENCES auth."user"(id) ON DELETE CASCADE,
  access_token text,
  refresh_token text,
  id_token text,
  access_token_expires_at timestamptz,
  refresh_token_expires_at timestamptz,
  scope text,
  password text,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL
);

CREATE TABLE auth.verification (
  id text PRIMARY KEY,
  identifier text NOT NULL,
  value text NOT NULL,
  expires_at timestamptz NOT NULL,
  created_at timestamptz,
  updated_at timestamptz
);

CREATE TABLE dstack.action_log (
  id uuid PRIMARY KEY,
  created_at timestamptz NOT NULL,
  action text NOT NULL,
  kind text NOT NULL CONSTRAINT action_log_kind_check CHECK (kind IN ('read', 'write')),
  actor_id text REFERENCES auth."user"(id) ON DELETE SET NULL,
  via text NOT NULL CONSTRAINT action_log_via_check CHECK (via IN ('http', 'mcp', 'webhook', 'workflow', 'schedule')),
  via_ref text,
  client text,
  ip text,
  trace_id text,
  input jsonb,
  result jsonb NOT NULL,
  ok boolean NOT NULL,
  error_code text,
  duration_ms integer NOT NULL,
  idempotency_key text,
  request_id text NOT NULL
);
CREATE INDEX action_log_created_at_idx ON dstack.action_log (created_at);
CREATE INDEX action_log_actor_idx ON dstack.action_log (actor_id, created_at);
CREATE INDEX action_log_request_idx ON dstack.action_log (request_id);
CREATE INDEX action_log_via_ref_idx ON dstack.action_log (via_ref);

CREATE TABLE dstack.change_log (
  id uuid PRIMARY KEY,
  created_at timestamptz NOT NULL,
  action_log_id uuid REFERENCES dstack.action_log(id) ON DELETE SET NULL,
  record_table text NOT NULL,
  record_id text NOT NULL,
  op text NOT NULL CONSTRAINT change_log_op_check CHECK (op IN ('insert', 'update', 'delete')),
  before jsonb,
  after jsonb
);
CREATE INDEX change_log_record_idx ON dstack.change_log (record_table, record_id);
CREATE INDEX change_log_action_log_idx ON dstack.change_log (action_log_id);

CREATE TABLE dstack.event_log (
  id uuid PRIMARY KEY,
  seq bigint GENERATED ALWAYS AS IDENTITY NOT NULL UNIQUE,
  created_at timestamptz NOT NULL,
  action_log_id uuid REFERENCES dstack.action_log(id) ON DELETE SET NULL,
  name text NOT NULL,
  payload jsonb
);
CREATE INDEX event_log_action_log_idx ON dstack.event_log (action_log_id);
CREATE INDEX event_log_name_idx ON dstack.event_log (name);

CREATE TABLE dstack.error_log (
  id uuid PRIMARY KEY,
  created_at timestamptz NOT NULL,
  source text NOT NULL CONSTRAINT error_log_source_check
    CHECK (source IN ('action', 'workflow_step', 'integration', 'webhook', 'schedule', 'process')),
  source_ref text,
  request_id text,
  trace_id text,
  fingerprint text NOT NULL,
  error_type text NOT NULL,
  message text NOT NULL,
  stack text,
  context jsonb
);
CREATE INDEX error_log_created_at_idx ON dstack.error_log (created_at);
CREATE INDEX error_log_fingerprint_idx ON dstack.error_log (fingerprint, created_at);
CREATE INDEX error_log_request_idx ON dstack.error_log (request_id);

-- Each kind of error once: the same type thrown from the same place.
CREATE VIEW dstack.error_groups AS
SELECT fingerprint,
       (array_agg(error_type ORDER BY created_at DESC))[1] AS error_type,
       (array_agg(source ORDER BY created_at DESC))[1] AS source,
       (array_agg(message ORDER BY created_at DESC))[1] AS last_message,
       count(*)::integer AS count,
       min(created_at) AS first_seen,
       max(created_at) AS last_seen
  FROM dstack.error_log
 GROUP BY fingerprint;

CREATE TABLE dstack.workflow_runs (
  run_id text PRIMARY KEY,
  workflow text NOT NULL,
  actor_id text REFERENCES auth."user"(id) ON DELETE SET NULL,
  action_log_id uuid REFERENCES dstack.action_log(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL
);
CREATE INDEX workflow_runs_created_at_idx ON dstack.workflow_runs (created_at);

CREATE TABLE dstack.idempotency_keys (
  actor_id text NOT NULL,
  action text NOT NULL,
  key text NOT NULL,
  input_hash text NOT NULL,
  response jsonb,
  created_at timestamptz NOT NULL,
  PRIMARY KEY (actor_id, action, key)
);
CREATE INDEX idempotency_keys_created_at_idx ON dstack.idempotency_keys (created_at);

CREATE TABLE dstack.permission_grants (
  actor_id text NOT NULL,
  permission text NOT NULL,
  PRIMARY KEY (actor_id, permission)
);
