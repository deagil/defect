import type { Schema } from "effect";
import type { Result } from "./result.js";

export type RecordChange = {
  tableName: string;
  recordId: string;
  op: "insert" | "update" | "delete";
  before: unknown;
  after: unknown;
};

export type ActionContext = {
  actorId: string | null;
  requestId: string;
  idempotencyKey: string | null;
  recordChange: (change: RecordChange) => void;
};

export type ActionDef<I = unknown, O = unknown> = {
  name: string;
  kind: "read" | "write";
  auth: "public" | "session";
  description: string;
  input: Schema.ConstraintDecoder<I>;
  output: Schema.ConstraintDecoder<O>;
  events: string[];
  handler: (ctx: ActionContext, input: I) => Promise<Result<O>>;
};
