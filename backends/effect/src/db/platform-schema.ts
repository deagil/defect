import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  // dstack:multi-tenant
  foreignKey,
  // dstack:end multi-tenant
  index,
  integer,
  jsonb,
  pgSchema,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";

const instant = (name: string) => timestamp(name, { withTimezone: true });

/** better-auth's tables. better-auth writes them; actions only read. */
export const authSchema = pgSchema("auth");

/** dstack's own tables. Only the runner writes them; apps read them through core helpers. */
export const dstackSchema = pgSchema("dstack");

export const user = authSchema.table("user", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: boolean("email_verified").notNull(),
  image: text("image"),
  createdAt: instant("created_at").notNull(),
  updatedAt: instant("updated_at").notNull(),
});

export const session = authSchema.table("session", {
  id: text("id").primaryKey(),
  expiresAt: instant("expires_at").notNull(),
  token: text("token").notNull().unique(),
  createdAt: instant("created_at").notNull(),
  updatedAt: instant("updated_at").notNull(),
  ipAddress: text("ip_address"),
  userAgent: text("user_agent"),
  userId: text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  // dstack:multi-tenant
  /** The organisation the person last switched to. */
  activeOrgId: text("active_org_id"),
  // dstack:end multi-tenant
});
// dstack:multi-tenant

/** Tenants. Shown to users under whatever name suits the app, but always `org` in code. */
export const organisation = authSchema.table("organisation", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  slug: text("slug").notNull().unique(),
  logo: text("logo"),
  createdAt: instant("created_at").notNull(),
  metadata: text("metadata"),
});

/** Who belongs to which organisation. What they may do there comes from their roles, not from `role`. */
export const member = authSchema.table(
  "member",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id")
      .notNull()
      .references(() => organisation.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    /** better-auth's own role. Unused. */
    role: text("role").notNull(),
    createdAt: instant("created_at").notNull(),
  },
  (table) => [
    unique("member_org_user_key").on(table.orgId, table.userId),
    index("member_user_id_idx").on(table.userId),
  ],
);

export const invitation = authSchema.table(
  "invitation",
  {
    // The id is what lets the invited person in, so it must be impossible to guess.
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    orgId: text("org_id")
      .notNull()
      .references(() => organisation.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    /** The dstack role the person gets when they accept. */
    role: text("role").notNull(),
    status: text("status").notNull(),
    expiresAt: instant("expires_at")
      .notNull()
      .default(sql`now() + interval '7 days'`),
    createdAt: instant("created_at").notNull().defaultNow(),
    inviterId: text("inviter_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
  },
  (table) => [index("invitation_org_id_idx").on(table.orgId), index("invitation_email_idx").on(table.email)],
);

/** The organisation a log row belongs to. Null for calls made outside any, such as public actions. */
const logOrgId = () => text("org_id").references(() => organisation.id, { onDelete: "set null" });
// dstack:end multi-tenant

export const account = authSchema.table("account", {
  id: text("id").primaryKey(),
  accountId: text("account_id").notNull(),
  providerId: text("provider_id").notNull(),
  userId: text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  accessToken: text("access_token"),
  refreshToken: text("refresh_token"),
  idToken: text("id_token"),
  accessTokenExpiresAt: instant("access_token_expires_at"),
  refreshTokenExpiresAt: instant("refresh_token_expires_at"),
  scope: text("scope"),
  password: text("password"),
  createdAt: instant("created_at").notNull(),
  updatedAt: instant("updated_at").notNull(),
});

export const verification = authSchema.table("verification", {
  id: text("id").primaryKey(),
  identifier: text("identifier").notNull(),
  value: text("value").notNull(),
  expiresAt: instant("expires_at").notNull(),
  createdAt: instant("created_at"),
  updatedAt: instant("updated_at"),
});

/** How often each address used each of better-auth's own routes. better-auth clears old rows itself. */
export const authRateLimit = authSchema.table("rate_limit", {
  id: text("id").primaryKey(),
  key: text("key").notNull().unique(),
  count: integer("count").notNull(),
  /** Milliseconds since 1970. */
  lastRequest: bigint("last_request", { mode: "number" }).notNull(),
});

/* Tables for better-auth plugins: passkeys, and the OAuth provider that MCP clients sign in through. They
   exist in every app, so turning those features on or off never needs a migration. */

export const jwks = authSchema.table("jwks", {
  id: text("id").primaryKey(),
  publicKey: text("public_key").notNull(),
  privateKey: text("private_key").notNull(),
  createdAt: instant("created_at").notNull(),
  expiresAt: instant("expires_at"),
  alg: text("alg"),
  crv: text("crv"),
});

export const passkey = authSchema.table(
  "passkey",
  {
    id: text("id").primaryKey(),
    name: text("name"),
    publicKey: text("public_key").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    credentialID: text("credential_id").notNull(),
    counter: integer("counter").notNull(),
    deviceType: text("device_type").notNull(),
    backedUp: boolean("backed_up").notNull(),
    transports: text("transports"),
    createdAt: instant("created_at"),
    aaguid: text("aaguid"),
  },
  (table) => [index("passkey_user_id_idx").on(table.userId), index("passkey_credential_id_idx").on(table.credentialID)],
);

export const oauthClient = authSchema.table(
  "oauth_client",
  {
    id: text("id").primaryKey(),
    clientId: text("client_id").notNull().unique(),
    clientSecret: text("client_secret"),
    clientDiscoveryId: text("client_discovery_id"),
    disabled: boolean("disabled"),
    skipConsent: boolean("skip_consent"),
    enableEndSession: boolean("enable_end_session"),
    subjectType: text("subject_type"),
    scopes: text("scopes").array(),
    clientCredentialsScopes: text("client_credentials_scopes").array(),
    userId: text("user_id").references(() => user.id, { onDelete: "set null" }),
    createdAt: instant("created_at"),
    updatedAt: instant("updated_at"),
    name: text("name"),
    uri: text("uri"),
    icon: text("icon"),
    contacts: text("contacts").array(),
    tos: text("tos"),
    policy: text("policy"),
    softwareId: text("software_id"),
    softwareVersion: text("software_version"),
    softwareStatement: text("software_statement"),
    redirectUris: text("redirect_uris").array().notNull(),
    postLogoutRedirectUris: text("post_logout_redirect_uris").array(),
    backchannelLogoutUri: text("backchannel_logout_uri"),
    backchannelLogoutSessionRequired: boolean("backchannel_logout_session_required"),
    tokenEndpointAuthMethod: text("token_endpoint_auth_method"),
    applicationType: text("application_type"),
    jwks: text("jwks"),
    jwksUri: text("jwks_uri"),
    grantTypes: text("grant_types").array(),
    responseTypes: text("response_types").array(),
    requirePKCE: boolean("require_p_k_c_e"),
    dpopBoundAccessTokens: boolean("dpop_bound_access_tokens"),
    referenceId: text("reference_id"),
    metadata: jsonb("metadata"),
  },
  (table) => [index("oauth_client_user_id_idx").on(table.userId)],
);

export const oauthResource = authSchema.table("oauth_resource", {
  id: text("id").primaryKey(),
  identifier: text("identifier").notNull().unique(),
  name: text("name").notNull(),
  accessTokenTtl: integer("access_token_ttl"),
  refreshTokenTtl: integer("refresh_token_ttl"),
  signingAlgorithm: text("signing_algorithm"),
  signingKeyId: text("signing_key_id"),
  allowedScopes: text("allowed_scopes").array(),
  customClaims: jsonb("custom_claims"),
  dpopBoundAccessTokensRequired: boolean("dpop_bound_access_tokens_required"),
  disabled: boolean("disabled"),
  createdAt: instant("created_at"),
  updatedAt: instant("updated_at"),
  policyVersion: integer("policy_version"),
  metadata: jsonb("metadata"),
});

export const oauthClientResource = authSchema.table(
  "oauth_client_resource",
  {
    id: text("id").primaryKey(),
    clientId: text("client_id")
      .notNull()
      .references(() => oauthClient.clientId, { onDelete: "cascade" }),
    resourceId: text("resource_id")
      .notNull()
      .references(() => oauthResource.identifier, { onDelete: "cascade" }),
    metadata: jsonb("metadata"),
    createdAt: instant("created_at"),
  },
  (table) => [
    index("oauth_client_resource_client_id_idx").on(table.clientId),
    index("oauth_client_resource_resource_id_idx").on(table.resourceId),
  ],
);

export const oauthRefreshToken = authSchema.table(
  "oauth_refresh_token",
  {
    id: text("id").primaryKey(),
    token: text("token").notNull().unique(),
    clientId: text("client_id")
      .notNull()
      .references(() => oauthClient.clientId),
    sessionId: text("session_id").references(() => session.id, { onDelete: "set null" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    referenceId: text("reference_id"),
    authorizationCodeId: text("authorization_code_id"),
    resources: text("resources").array(),
    requestedUserInfoClaims: text("requested_user_info_claims").array(),
    expiresAt: instant("expires_at").notNull(),
    createdAt: instant("created_at").notNull(),
    revoked: instant("revoked"),
    rotatedAt: instant("rotated_at"),
    rotationReplayResponse: text("rotation_replay_response"),
    rotationReplayExpiresAt: instant("rotation_replay_expires_at"),
    authTime: instant("auth_time"),
    confirmation: jsonb("confirmation"),
    scopes: text("scopes").array().notNull(),
  },
  (table) => [
    index("oauth_refresh_token_client_id_idx").on(table.clientId),
    index("oauth_refresh_token_session_id_idx").on(table.sessionId),
    index("oauth_refresh_token_user_id_idx").on(table.userId),
    index("oauth_refresh_token_authorization_code_id_idx").on(table.authorizationCodeId),
  ],
);

export const oauthAccessToken = authSchema.table(
  "oauth_access_token",
  {
    id: text("id").primaryKey(),
    token: text("token").notNull().unique(),
    clientId: text("client_id")
      .notNull()
      .references(() => oauthClient.clientId),
    sessionId: text("session_id").references(() => session.id, { onDelete: "set null" }),
    userId: text("user_id").references(() => user.id, { onDelete: "cascade" }),
    referenceId: text("reference_id"),
    authorizationCodeId: text("authorization_code_id"),
    resources: text("resources").array(),
    requestedUserInfoClaims: text("requested_user_info_claims").array(),
    refreshId: text("refresh_id").references(() => oauthRefreshToken.id),
    expiresAt: instant("expires_at").notNull(),
    createdAt: instant("created_at").notNull(),
    revoked: instant("revoked"),
    confirmation: jsonb("confirmation"),
    scopes: text("scopes").array().notNull(),
  },
  (table) => [
    index("oauth_access_token_client_id_idx").on(table.clientId),
    index("oauth_access_token_session_id_idx").on(table.sessionId),
    index("oauth_access_token_user_id_idx").on(table.userId),
    index("oauth_access_token_authorization_code_id_idx").on(table.authorizationCodeId),
    index("oauth_access_token_refresh_id_idx").on(table.refreshId),
  ],
);

export const oauthConsent = authSchema.table(
  "oauth_consent",
  {
    id: text("id").primaryKey(),
    clientId: text("client_id")
      .notNull()
      .references(() => oauthClient.clientId),
    userId: text("user_id").references(() => user.id, { onDelete: "cascade" }),
    referenceId: text("reference_id"),
    resources: text("resources").array(),
    requestedUserInfoClaims: text("requested_user_info_claims").array(),
    scopes: text("scopes").array().notNull(),
    createdAt: instant("created_at").notNull(),
    updatedAt: instant("updated_at").notNull(),
  },
  (table) => [
    index("oauth_consent_client_id_idx").on(table.clientId),
    index("oauth_consent_user_id_idx").on(table.userId),
  ],
);

export const oauthClientAssertion = authSchema.table("oauth_client_assertion", {
  id: text("id").primaryKey(),
  expiresAt: instant("expires_at").notNull(),
});

/** How a call reached the runner. */
const VIAS = ["http", "mcp", "webhook", "workflow", "schedule"] as const;
export type Via = (typeof VIAS)[number];

/** One row per action call that was recorded: every write attempt, and reads with `auditRead`. */
export const actionLog = dstackSchema.table(
  "action_log",
  {
    id: uuid("id").primaryKey(),
    // dstack:multi-tenant
    orgId: logOrgId(),
    // dstack:end multi-tenant
    createdAt: instant("created_at").notNull(),
    action: text("action").notNull(),
    kind: text("kind").notNull(),
    /** The accountable user. Workflow steps inherit the user who started the run. */
    actorId: text("actor_id").references(() => user.id, { onDelete: "set null" }),
    via: text("via").$type<Via>().notNull(),
    /** Which webhook delivery, workflow run or schedule. */
    viaRef: text("via_ref"),
    /** What sent the call, as the caller describes it. A debugging hint, never used for permissions. */
    client: text("client"),
    ip: text("ip"),
    traceId: text("trace_id"),
    input: jsonb("input"),
    result: jsonb("result").notNull(),
    ok: boolean("ok").notNull(),
    errorCode: text("error_code"),
    durationMs: integer("duration_ms").notNull(),
    idempotencyKey: text("idempotency_key"),
    requestId: text("request_id").notNull(),
  },
  (table) => [
    check("action_log_kind_check", sql`${table.kind} IN ('read', 'write')`),
    check("action_log_via_check", sql`${table.via} IN ('http', 'mcp', 'webhook', 'workflow', 'schedule')`),
    index("action_log_created_at_idx").on(table.createdAt),
    // dstack:multi-tenant
    index("action_log_org_idx").on(table.orgId, table.createdAt),
    // dstack:end multi-tenant
    index("action_log_actor_idx").on(table.actorId, table.createdAt),
    index("action_log_request_idx").on(table.requestId),
    index("action_log_via_ref_idx").on(table.viaRef),
  ],
);

/** One row per changed record, with `before` and `after`. */
export const changeLog = dstackSchema.table(
  "change_log",
  {
    id: uuid("id").primaryKey(),
    // dstack:multi-tenant
    orgId: logOrgId(),
    // dstack:end multi-tenant
    createdAt: instant("created_at").notNull(),
    actionLogId: uuid("action_log_id").references(() => actionLog.id, { onDelete: "set null" }),
    recordTable: text("record_table").notNull(),
    recordId: text("record_id").notNull(),
    op: text("op").notNull(),
    before: jsonb("before"),
    after: jsonb("after"),
  },
  (table) => [
    check("change_log_op_check", sql`${table.op} IN ('insert', 'update', 'delete')`),
    index("change_log_record_idx").on(table.recordTable, table.recordId),
    index("change_log_action_log_idx").on(table.actionLogId),
  ],
);

/** Events actions emitted, in the order `seq` gives them. */
export const eventLog = dstackSchema.table(
  "event_log",
  {
    id: uuid("id").primaryKey(),
    // dstack:multi-tenant
    orgId: logOrgId(),
    // dstack:end multi-tenant
    seq: bigint("seq", { mode: "number" }).generatedAlwaysAsIdentity().notNull().unique(),
    createdAt: instant("created_at").notNull(),
    actionLogId: uuid("action_log_id").references(() => actionLog.id, { onDelete: "set null" }),
    name: text("name").notNull(),
    payload: jsonb("payload"),
  },
  (table) => [index("event_log_action_log_idx").on(table.actionLogId), index("event_log_name_idx").on(table.name)],
);

/** Unexpected errors, written outside the failing transaction. See core/errors.ts. */
export const errorLog = dstackSchema.table(
  "error_log",
  {
    id: uuid("id").primaryKey(),
    // dstack:multi-tenant
    orgId: logOrgId(),
    // dstack:end multi-tenant
    createdAt: instant("created_at").notNull(),
    source: text("source").notNull(),
    sourceRef: text("source_ref"),
    requestId: text("request_id"),
    traceId: text("trace_id"),
    fingerprint: text("fingerprint").notNull(),
    errorType: text("error_type").notNull(),
    message: text("message").notNull(),
    stack: text("stack"),
    context: jsonb("context"),
  },
  (table) => [
    check(
      "error_log_source_check",
      sql`${table.source} IN ('action', 'workflow_step', 'integration', 'webhook', 'schedule', 'process')`,
    ),
    index("error_log_created_at_idx").on(table.createdAt),
    index("error_log_fingerprint_idx").on(table.fingerprint, table.createdAt),
    index("error_log_request_idx").on(table.requestId),
  ],
);

/** `error_log` grouped by fingerprint, newest details first. A view, defined in the migration. */
export const errorGroups = dstackSchema
  .view("error_groups", {
    // dstack:multi-tenant
    orgId: text("org_id"),
    // dstack:end multi-tenant
    fingerprint: text("fingerprint").notNull(),
    errorType: text("error_type").notNull(),
    source: text("source").notNull(),
    lastMessage: text("last_message").notNull(),
    count: integer("count").notNull(),
    firstSeen: instant("first_seen").notNull(),
    lastSeen: instant("last_seen").notNull(),
  })
  .existing();

/** Workflow runs started by actions, and the user each run acts for. */
export const workflowRuns = dstackSchema.table(
  "workflow_runs",
  {
    runId: text("run_id").primaryKey(),
    // dstack:multi-tenant
    orgId: logOrgId(),
    // dstack:end multi-tenant
    workflow: text("workflow").notNull(),
    actorId: text("actor_id").references(() => user.id, { onDelete: "set null" }),
    actionLogId: uuid("action_log_id").references(() => actionLog.id, { onDelete: "set null" }),
    createdAt: instant("created_at").notNull(),
  },
  (table) => [index("workflow_runs_created_at_idx").on(table.createdAt)],
);

export const idempotencyKeys = dstackSchema.table(
  "idempotency_keys",
  {
    // dstack:multi-tenant
    /** Empty for calls made outside any organisation. */
    orgId: text("org_id").notNull(),
    // dstack:end multi-tenant
    /** The key space: the caller's id, or the workflow run or webhook delivery. */
    actorId: text("actor_id").notNull(),
    action: text("action").notNull(),
    key: text("key").notNull(),
    inputHash: text("input_hash").notNull(),
    response: jsonb("response"),
    createdAt: instant("created_at").notNull(),
  },
  (table) => [
    // dstack:multi-tenant
    primaryKey({ columns: [table.orgId, table.actorId, table.action, table.key] }),
    // dstack:end multi-tenant
    // dstack:single-tenant
    // primaryKey({ columns: [table.actorId, table.action, table.key] }),
    // dstack:end single-tenant
    index("idempotency_keys_created_at_idx").on(table.createdAt),
  ],
);

/** Calls counted for the rate limits: who made them, how many, and since when (`core/rate-limit.ts`). */
export const rateLimits = dstackSchema.table(
  "rate_limits",
  {
    key: text("key").primaryKey(),
    calls: integer("calls").notNull(),
    createdAt: instant("created_at").notNull(),
  },
  (table) => [index("rate_limits_created_at_idx").on(table.createdAt)],
);

/** Every permission the actions declare. The server refreshes this list when it starts. */
export const permission = dstackSchema.table("permission", {
  name: text("name").primaryKey(),
});

/** Roles hold permissions, and people hold roles. A managed role's permissions follow the code. */
export const role = dstackSchema.table(
  "role",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    // dstack:multi-tenant
    orgId: text("org_id")
      .notNull()
      .references(() => organisation.id, { onDelete: "cascade" }),
    // dstack:end multi-tenant
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    managed: boolean("managed").notNull().default(false),
    createdAt: instant("created_at").notNull().defaultNow(),
  },
  // dstack:multi-tenant
  // The second constraint lets other tables check that a role belongs to the same organisation.
  (table) => [
    unique("role_org_name_key").on(table.orgId, table.name),
    unique("role_id_org_key").on(table.id, table.orgId),
  ],
  // dstack:end multi-tenant
  // dstack:single-tenant
  // (table) => [unique("role_name_key").on(table.name)],
  // dstack:end single-tenant
);

export const rolePermission = dstackSchema.table(
  "role_permission",
  {
    // dstack:multi-tenant
    orgId: text("org_id").notNull(),
    // dstack:end multi-tenant
    roleId: uuid("role_id")
      .notNull()
      .references(() => role.id, { onDelete: "cascade" }),
    permission: text("permission")
      .notNull()
      .references(() => permission.name),
  },
  (table) => [
    primaryKey({ columns: [table.roleId, table.permission] }),
    // dstack:multi-tenant
    foreignKey({ columns: [table.roleId, table.orgId], foreignColumns: [role.id, role.orgId] }).onDelete("cascade"),
    // dstack:end multi-tenant
    index("role_permission_permission_idx").on(table.permission),
  ],
);

export const userRole = dstackSchema.table(
  "user_role",
  {
    // dstack:multi-tenant
    orgId: text("org_id").notNull(),
    // dstack:end multi-tenant
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    roleId: uuid("role_id")
      .notNull()
      .references(() => role.id, { onDelete: "cascade" }),
    createdAt: instant("created_at").notNull().defaultNow(),
  },
  // dstack:multi-tenant
  (table) => [
    primaryKey({ columns: [table.userId, table.roleId] }),
    foreignKey({ columns: [table.roleId, table.orgId], foreignColumns: [role.id, role.orgId] }).onDelete("cascade"),
    // Only members hold roles, and leaving takes them away.
    foreignKey({ columns: [table.orgId, table.userId], foreignColumns: [member.orgId, member.userId] }).onDelete(
      "cascade",
    ),
    index("user_role_role_id_idx").on(table.roleId),
  ],
  // dstack:end multi-tenant
  // dstack:single-tenant
  // (table) => [primaryKey({ columns: [table.userId, table.roleId] }), index("user_role_role_id_idx").on(table.roleId)],
  // dstack:end single-tenant
);

/** A permission given to one person directly, for exceptions. Roles are the usual way. */
export const permissionGrants = dstackSchema.table(
  "permission_grants",
  {
    // dstack:multi-tenant
    orgId: text("org_id").notNull(),
    // dstack:end multi-tenant
    actorId: text("actor_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    permission: text("permission")
      .notNull()
      .references(() => permission.name),
  },
  (table) => [
    // dstack:multi-tenant
    primaryKey({ columns: [table.orgId, table.actorId, table.permission] }),
    foreignKey({ columns: [table.orgId, table.actorId], foreignColumns: [member.orgId, member.userId] }).onDelete(
      "cascade",
    ),
    // dstack:end multi-tenant
    // dstack:single-tenant
    // primaryKey({ columns: [table.actorId, table.permission] }),
    // dstack:end single-tenant
    index("permission_grants_permission_idx").on(table.permission),
  ],
);
