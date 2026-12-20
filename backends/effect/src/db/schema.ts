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
