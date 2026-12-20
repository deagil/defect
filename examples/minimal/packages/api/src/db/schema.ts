import { integer, jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

export const auditLog = pgTable("audit_log", {
  id: uuid("id").primaryKey(),
  at: timestamp("at", { withTimezone: true }).notNull(),
  actorId: text("actor_id"),
  action: text("action").notNull(),
  kind: text("kind").notNull(),
  input: jsonb("input").notNull(),
  result: jsonb("result").notNull(),
  idempotencyKey: text("idempotency_key"),
  requestId: text("request_id").notNull(),
});

export const recordChanges = pgTable("record_changes", {
  id: uuid("id").primaryKey(),
  at: timestamp("at", { withTimezone: true }).notNull(),
  auditId: uuid("audit_id").notNull(),
  tableName: text("table_name").notNull(),
  recordId: text("record_id").notNull(),
  op: text("op").notNull(),
  before: jsonb("before"),
  after: jsonb("after"),
});

export const idempotencyKeys = pgTable("idempotency_keys", {
  key: text("key").primaryKey(),
  action: text("action").notNull(),
  response: jsonb("response").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
});

export const invoices = pgTable("invoices", {
  id: text("id").primaryKey(),
  status: text("status").notNull(),
  amountCents: integer("amount_cents").notNull(),
  approvedBy: text("approved_by"),
});

export const user = pgTable("user", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull(),
  emailVerified: integer("email_verified").notNull(),
  image: text("image"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull(),
});

export const session = pgTable("session", {
  id: text("id").primaryKey(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  token: text("token").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull(),
  ipAddress: text("ip_address"),
  userAgent: text("user_agent"),
  userId: text("user_id").notNull(),
});
