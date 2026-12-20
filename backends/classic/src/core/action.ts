import type { z } from "zod";
import type { Database } from "../db/client.js";
import type { Result } from "./result.js";

export type Queryable = Pick<Database, "select" | "insert" | "update" | "delete">;

export type RecordChange = {
  tableName: string;
  recordId: string;
  op: "insert" | "update" | "delete";
  before: unknown;
  after: unknown;
};

export type ActionContext = {
  db: Queryable;
  actorId: string | null;
  requestId: string;
  idempotencyKey: string | null;
  recordChange: (change: RecordChange) => void;
};

export type ActionKind = "read" | "write";
export type ActionAuth = "public" | "session";

export type ActionDef<I = unknown, O = unknown> = {
  name: string;
  kind: ActionKind;
  auth: ActionAuth;
  description: string;
  input: z.ZodType<I>;
  output: z.ZodType<O>;
  events: string[];
  handler: (ctx: ActionContext, input: I) => Promise<Result<O>>;
};

export type RunRequest = {
  actorId: string | null;
  requestId: string;
  idempotencyKey: string | null;
};
