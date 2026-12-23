import type { InterruptRecord, RunRecord } from "@tanstack/ai-persistence";
import type { ModelMessage, StreamChunk } from "@tanstack/ai";
import {
  type AnyPgColumn,
  foreignKey,
  index,
  integer,
  json,
  pgTable,
  primaryKey,
  text,
  timestamp,
} from "drizzle-orm/pg-core";
// defect:multi-tenant
import { organisation } from "./platform-schema.js";
// defect:end multi-tenant
import { user } from "./platform-schema.js";

/** Whose chat it is. Everything of the assistant's belongs to one person, in one organisation if the app has them. */
const owner = {
  // defect:multi-tenant
  orgId: text("org_id")
    .notNull()
    .references(() => organisation.id, { onDelete: "cascade" }),
  // defect:end multi-tenant
  personId: text("person_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
};
type Owned = Record<keyof typeof owner, AnyPgColumn>;
const ownerOf = (table: Owned) =>
  [
    // defect:multi-tenant
    table.orgId,
    // defect:end multi-tenant
    // First in every key, so that the keys also find all of a person's rows.
    table.personId,
  ] as const;

/** A person's conversation with the assistant. They have one at a time. */
export const assistantChats = pgTable(
  "assistant_chats",
  {
    ...owner,
    id: text("id").notNull(),
    /** The browser tab that does the steps on the page. Others wait, or no step would be done once. */
    tab: text("tab").notNull(),
    /** One more after each change, so that the person's other devices know to look again. */
    version: integer("version").notNull().default(1),
    // Not jsonb, which refuses a few characters that a model or a page can produce.
    messages: json("messages").$type<ModelMessage[]>().notNull().default([]),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [...ownerOf(table), table.id] })],
);

/** Each time the assistant went to work: from a message or an answer, until it was done or had to ask. */
export const assistantRuns = pgTable(
  "assistant_runs",
  {
    ...owner,
    id: text("id").notNull(),
    chatId: text("chat_id").notNull(),
    record: json("record").$type<RunRecord>().notNull(),
    /** How many messages there were before it said anything. */
    startsAt: integer("starts_at").notNull(),
    /** Renewed while a server works on it. An old one means that the server is gone. */
    beatAt: timestamp("beat_at", { withTimezone: true }).notNull().defaultNow(),
    /** Set once `assistant_log` has all of it. */
    closedAt: timestamp("closed_at", { withTimezone: true }),
  },
  (table) => [
    primaryKey({ columns: [...ownerOf(table), table.id] }),
    foreignKey({
      columns: [...ownerOf(table), table.chatId],
      foreignColumns: [...ownerOf(assistantChats), assistantChats.id],
    }).onDelete("cascade"),
    index("assistant_runs_chat_idx").on(...ownerOf(table), table.chatId),
  ],
);

/** What a run has to wait for: a yes or no from the person, or a step on their page. */
export const assistantInterrupts = pgTable(
  "assistant_interrupts",
  {
    ...owner,
    id: text("id").notNull(),
    chatId: text("chat_id").notNull(),
    record: json("record").$type<InterruptRecord>().notNull(),
  },
  (table) => [
    primaryKey({ columns: [...ownerOf(table), table.id] }),
    foreignKey({
      columns: [...ownerOf(table), table.chatId],
      foreignColumns: [...ownerOf(assistantChats), assistantChats.id],
    }).onDelete("cascade"),
    index("assistant_interrupts_chat_idx").on(...ownerOf(table), table.chatId),
  ],
);

/** What a run said, bit by bit, so that a browser can follow it from any point. Kept until the next run. */
export const assistantLog = pgTable(
  "assistant_log",
  {
    ...owner,
    runId: text("run_id").notNull(),
    seq: integer("seq").notNull(),
    chunk: json("chunk").$type<StreamChunk>().notNull(),
  },
  (table) => [
    primaryKey({ columns: [...ownerOf(table), table.runId, table.seq] }),
    foreignKey({
      columns: [...ownerOf(table), table.runId],
      foreignColumns: [...ownerOf(assistantRuns), assistantRuns.id],
    }).onDelete("cascade"),
  ],
);
