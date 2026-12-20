CREATE TABLE audit_log (
  id uuid PRIMARY KEY,
  at timestamptz NOT NULL,
  actor_id text,
  action text NOT NULL,
  kind text NOT NULL,
  input jsonb,
  result jsonb NOT NULL,
  idempotency_key text,
  request_id text NOT NULL
);

CREATE TABLE record_changes (
  id uuid PRIMARY KEY,
  at timestamptz NOT NULL,
  audit_id uuid NOT NULL REFERENCES audit_log(id),
  table_name text NOT NULL,
  record_id text NOT NULL,
  op text NOT NULL,
  before jsonb,
  after jsonb
);
CREATE INDEX record_changes_record_idx ON record_changes (table_name, record_id);

CREATE TABLE domain_events (
  id uuid PRIMARY KEY,
  at timestamptz NOT NULL,
  audit_id uuid NOT NULL REFERENCES audit_log(id),
  name text NOT NULL,
  payload jsonb
);

CREATE TABLE idempotency_keys (
  actor_id text NOT NULL,
  action text NOT NULL,
  key text NOT NULL,
  input_hash text NOT NULL,
  response jsonb,
  created_at timestamptz NOT NULL,
  PRIMARY KEY (actor_id, action, key)
);
CREATE INDEX idempotency_keys_created_at_idx ON idempotency_keys (created_at);

CREATE TABLE permission_grants (
  actor_id text NOT NULL,
  permission text NOT NULL,
  PRIMARY KEY (actor_id, permission)
);

CREATE TABLE "user" (
  id text PRIMARY KEY,
  name text NOT NULL,
  email text NOT NULL UNIQUE,
  email_verified boolean NOT NULL,
  image text,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL
);

CREATE TABLE session (
  id text PRIMARY KEY,
  expires_at timestamptz NOT NULL,
  token text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  ip_address text,
  user_agent text,
  user_id text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE
);

CREATE TABLE account (
  id text PRIMARY KEY,
  account_id text NOT NULL,
  provider_id text NOT NULL,
  user_id text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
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

CREATE TABLE verification (
  id text PRIMARY KEY,
  identifier text NOT NULL,
  value text NOT NULL,
  expires_at timestamptz NOT NULL,
  created_at timestamptz,
  updated_at timestamptz
);
