import { boolean, index, jsonb, pgTable, primaryKey, text, timestamp, uuid } from "drizzle-orm/pg-core";

const instant = (name: string) => timestamp(name, { withTimezone: true });

export const auditLog = pgTable("audit_log", {
  id: uuid("id").primaryKey(),
  at: instant("at").notNull(),
  actorId: text("actor_id"),
  action: text("action").notNull(),
  kind: text("kind").notNull(),
  input: jsonb("input"),
  result: jsonb("result").notNull(),
  idempotencyKey: text("idempotency_key"),
  requestId: text("request_id").notNull(),
});

export const recordChanges = pgTable(
  "record_changes",
  {
    id: uuid("id").primaryKey(),
    at: instant("at").notNull(),
    auditId: uuid("audit_id")
      .notNull()
      .references(() => auditLog.id),
    tableName: text("table_name").notNull(),
    recordId: text("record_id").notNull(),
    op: text("op").notNull(),
    before: jsonb("before"),
    after: jsonb("after"),
  },
  (table) => [index("record_changes_record_idx").on(table.tableName, table.recordId)],
);

export const domainEvents = pgTable("domain_events", {
  id: uuid("id").primaryKey(),
  at: instant("at").notNull(),
  auditId: uuid("audit_id")
    .notNull()
    .references(() => auditLog.id),
  name: text("name").notNull(),
  payload: jsonb("payload"),
});

export const idempotencyKeys = pgTable(
  "idempotency_keys",
  {
    actorId: text("actor_id").notNull(),
    action: text("action").notNull(),
    key: text("key").notNull(),
    inputHash: text("input_hash").notNull(),
    response: jsonb("response"),
    createdAt: instant("created_at").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.actorId, table.action, table.key] }),
    index("idempotency_keys_created_at_idx").on(table.createdAt),
  ],
);

export const permissionGrants = pgTable(
  "permission_grants",
  {
    actorId: text("actor_id").notNull(),
    permission: text("permission").notNull(),
  },
  (table) => [primaryKey({ columns: [table.actorId, table.permission] })],
);

export const user = pgTable("user", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: boolean("email_verified").notNull(),
  image: text("image"),
  createdAt: instant("created_at").notNull(),
  updatedAt: instant("updated_at").notNull(),
});

export const session = pgTable("session", {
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
});

export const account = pgTable("account", {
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

export const verification = pgTable("verification", {
  id: text("id").primaryKey(),
  identifier: text("identifier").notNull(),
  value: text("value").notNull(),
  expiresAt: instant("expires_at").notNull(),
  createdAt: instant("created_at"),
  updatedAt: instant("updated_at"),
});
