CREATE SCHEMA IF NOT EXISTS auth;
CREATE SCHEMA IF NOT EXISTS defect;

-- App tables live in public. The default search path starts with "$user", so a role named
-- defect would otherwise create and read them in the defect schema.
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

-- better-auth plugins: passkeys, and the OAuth provider MCP clients sign in through.
CREATE TABLE auth.jwks (
  id text PRIMARY KEY,
  public_key text NOT NULL,
  private_key text NOT NULL,
  created_at timestamptz NOT NULL,
  expires_at timestamptz,
  alg text,
  crv text
);
CREATE TABLE auth.passkey (
  id text PRIMARY KEY,
  name text,
  public_key text NOT NULL,
  user_id text NOT NULL REFERENCES auth."user"(id) ON DELETE CASCADE,
  credential_id text NOT NULL,
  counter integer NOT NULL,
  device_type text NOT NULL,
  backed_up boolean NOT NULL,
  transports text,
  created_at timestamptz,
  aaguid text
);
CREATE INDEX passkey_user_id_idx ON auth.passkey (user_id);
CREATE INDEX passkey_credential_id_idx ON auth.passkey (credential_id);
CREATE TABLE auth.oauth_client (
  id text PRIMARY KEY,
  client_id text NOT NULL UNIQUE,
  client_secret text,
  client_discovery_id text,
  disabled boolean,
  skip_consent boolean,
  enable_end_session boolean,
  subject_type text,
  scopes text[],
  client_credentials_scopes text[],
  user_id text REFERENCES auth."user"(id) ON DELETE SET NULL,
  created_at timestamptz,
  updated_at timestamptz,
  name text,
  uri text,
  icon text,
  contacts text[],
  tos text,
  policy text,
  software_id text,
  software_version text,
  software_statement text,
  redirect_uris text[] NOT NULL,
  post_logout_redirect_uris text[],
  backchannel_logout_uri text,
  backchannel_logout_session_required boolean,
  token_endpoint_auth_method text,
  application_type text,
  jwks text,
  jwks_uri text,
  grant_types text[],
  response_types text[],
  require_p_k_c_e boolean,
  dpop_bound_access_tokens boolean,
  reference_id text,
  metadata jsonb
);
CREATE INDEX oauth_client_user_id_idx ON auth.oauth_client (user_id);
CREATE TABLE auth.oauth_resource (
  id text PRIMARY KEY,
  identifier text NOT NULL UNIQUE,
  name text NOT NULL,
  access_token_ttl integer,
  refresh_token_ttl integer,
  signing_algorithm text,
  signing_key_id text,
  allowed_scopes text[],
  custom_claims jsonb,
  dpop_bound_access_tokens_required boolean,
  disabled boolean,
  created_at timestamptz,
  updated_at timestamptz,
  policy_version integer,
  metadata jsonb
);
CREATE TABLE auth.oauth_client_resource (
  id text PRIMARY KEY,
  client_id text NOT NULL REFERENCES auth.oauth_client(client_id) ON DELETE CASCADE,
  resource_id text NOT NULL REFERENCES auth.oauth_resource(identifier) ON DELETE CASCADE,
  metadata jsonb,
  created_at timestamptz
);
CREATE INDEX oauth_client_resource_client_id_idx ON auth.oauth_client_resource (client_id);
CREATE INDEX oauth_client_resource_resource_id_idx ON auth.oauth_client_resource (resource_id);
CREATE TABLE auth.oauth_refresh_token (
  id text PRIMARY KEY,
  token text NOT NULL UNIQUE,
  client_id text NOT NULL REFERENCES auth.oauth_client(client_id),
  session_id text REFERENCES auth.session(id) ON DELETE SET NULL,
  user_id text NOT NULL REFERENCES auth."user"(id) ON DELETE CASCADE,
  reference_id text,
  authorization_code_id text,
  resources text[],
  requested_user_info_claims text[],
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL,
  revoked timestamptz,
  rotated_at timestamptz,
  rotation_replay_response text,
  rotation_replay_expires_at timestamptz,
  auth_time timestamptz,
  confirmation jsonb,
  scopes text[] NOT NULL
);
CREATE INDEX oauth_refresh_token_client_id_idx ON auth.oauth_refresh_token (client_id);
CREATE INDEX oauth_refresh_token_session_id_idx ON auth.oauth_refresh_token (session_id);
CREATE INDEX oauth_refresh_token_user_id_idx ON auth.oauth_refresh_token (user_id);
CREATE INDEX oauth_refresh_token_authorization_code_id_idx ON auth.oauth_refresh_token (authorization_code_id);
CREATE TABLE auth.oauth_access_token (
  id text PRIMARY KEY,
  token text NOT NULL UNIQUE,
  client_id text NOT NULL REFERENCES auth.oauth_client(client_id),
  session_id text REFERENCES auth.session(id) ON DELETE SET NULL,
  user_id text REFERENCES auth."user"(id) ON DELETE CASCADE,
  reference_id text,
  authorization_code_id text,
  resources text[],
  requested_user_info_claims text[],
  refresh_id text REFERENCES auth.oauth_refresh_token(id),
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL,
  revoked timestamptz,
  confirmation jsonb,
  scopes text[] NOT NULL
);
CREATE INDEX oauth_access_token_client_id_idx ON auth.oauth_access_token (client_id);
CREATE INDEX oauth_access_token_session_id_idx ON auth.oauth_access_token (session_id);
CREATE INDEX oauth_access_token_user_id_idx ON auth.oauth_access_token (user_id);
CREATE INDEX oauth_access_token_authorization_code_id_idx ON auth.oauth_access_token (authorization_code_id);
CREATE INDEX oauth_access_token_refresh_id_idx ON auth.oauth_access_token (refresh_id);
CREATE TABLE auth.oauth_consent (
  id text PRIMARY KEY,
  client_id text NOT NULL REFERENCES auth.oauth_client(client_id),
  user_id text REFERENCES auth."user"(id) ON DELETE CASCADE,
  reference_id text,
  resources text[],
  requested_user_info_claims text[],
  scopes text[] NOT NULL,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL
);
CREATE INDEX oauth_consent_client_id_idx ON auth.oauth_consent (client_id);
CREATE INDEX oauth_consent_user_id_idx ON auth.oauth_consent (user_id);
CREATE TABLE auth.oauth_client_assertion (
  id text PRIMARY KEY,
  expires_at timestamptz NOT NULL
);

CREATE TABLE defect.action_log (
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
CREATE INDEX action_log_created_at_idx ON defect.action_log (created_at);
CREATE INDEX action_log_actor_idx ON defect.action_log (actor_id, created_at);
CREATE INDEX action_log_request_idx ON defect.action_log (request_id);
CREATE INDEX action_log_via_ref_idx ON defect.action_log (via_ref);

CREATE TABLE defect.change_log (
  id uuid PRIMARY KEY,
  created_at timestamptz NOT NULL,
  action_log_id uuid REFERENCES defect.action_log(id) ON DELETE SET NULL,
  record_table text NOT NULL,
  record_id text NOT NULL,
  op text NOT NULL CONSTRAINT change_log_op_check CHECK (op IN ('insert', 'update', 'delete')),
  before jsonb,
  after jsonb
);
CREATE INDEX change_log_record_idx ON defect.change_log (record_table, record_id);
CREATE INDEX change_log_action_log_idx ON defect.change_log (action_log_id);

CREATE TABLE defect.event_log (
  id uuid PRIMARY KEY,
  seq bigint GENERATED ALWAYS AS IDENTITY NOT NULL UNIQUE,
  created_at timestamptz NOT NULL,
  action_log_id uuid REFERENCES defect.action_log(id) ON DELETE SET NULL,
  name text NOT NULL,
  payload jsonb
);
CREATE INDEX event_log_action_log_idx ON defect.event_log (action_log_id);
CREATE INDEX event_log_name_idx ON defect.event_log (name);

CREATE TABLE defect.error_log (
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
CREATE INDEX error_log_created_at_idx ON defect.error_log (created_at);
CREATE INDEX error_log_fingerprint_idx ON defect.error_log (fingerprint, created_at);
CREATE INDEX error_log_request_idx ON defect.error_log (request_id);

-- Each kind of error once: the same type thrown from the same place.
CREATE VIEW defect.error_groups AS
SELECT fingerprint,
       (array_agg(error_type ORDER BY created_at DESC))[1] AS error_type,
       (array_agg(source ORDER BY created_at DESC))[1] AS source,
       (array_agg(message ORDER BY created_at DESC))[1] AS last_message,
       count(*)::integer AS count,
       min(created_at) AS first_seen,
       max(created_at) AS last_seen
  FROM defect.error_log
 GROUP BY fingerprint;

CREATE TABLE defect.workflow_runs (
  run_id text PRIMARY KEY,
  workflow text NOT NULL,
  actor_id text REFERENCES auth."user"(id) ON DELETE SET NULL,
  action_log_id uuid REFERENCES defect.action_log(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL
);
CREATE INDEX workflow_runs_created_at_idx ON defect.workflow_runs (created_at);

CREATE TABLE defect.idempotency_keys (
  actor_id text NOT NULL,
  action text NOT NULL,
  key text NOT NULL,
  input_hash text NOT NULL,
  response jsonb,
  created_at timestamptz NOT NULL,
  PRIMARY KEY (actor_id, action, key)
);
CREATE INDEX idempotency_keys_created_at_idx ON defect.idempotency_keys (created_at);

-- Every permission the actions declare. The server refreshes this list when it starts.
CREATE TABLE defect.permission (
  name text PRIMARY KEY
);

-- Roles hold permissions, and people hold roles. A managed role's permissions follow the code.
CREATE TABLE defect.role (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  managed boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT role_name_key UNIQUE (name)
);

CREATE TABLE defect.role_permission (
  role_id uuid NOT NULL REFERENCES defect.role(id) ON DELETE CASCADE,
  -- A permission still held by a role cannot be dropped from the list.
  permission text NOT NULL REFERENCES defect.permission(name),
  PRIMARY KEY (role_id, permission)
);
CREATE INDEX role_permission_permission_idx ON defect.role_permission (permission);

CREATE TABLE defect.user_role (
  user_id text NOT NULL REFERENCES auth."user"(id) ON DELETE CASCADE,
  role_id uuid NOT NULL REFERENCES defect.role(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, role_id)
);
CREATE INDEX user_role_role_id_idx ON defect.user_role (role_id);

-- A permission given to one person directly, for exceptions. Roles are the usual way.
CREATE TABLE defect.permission_grants (
  actor_id text NOT NULL REFERENCES auth."user"(id) ON DELETE CASCADE,
  permission text NOT NULL REFERENCES defect.permission(name),
  PRIMARY KEY (actor_id, permission)
);
CREATE INDEX permission_grants_permission_idx ON defect.permission_grants (permission);
