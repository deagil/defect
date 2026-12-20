import { randomUUID } from "node:crypto";
import { Schema } from "effect";
import type pg from "pg";
import type { ActionDef, RecordChange } from "./action.js";
import { err, type Result } from "./result.js";

export type RunRequest = {
  actorId: string | null;
  requestId: string;
  idempotencyKey: string | null;
};

export async function runAction(
  pool: pg.Pool,
  actions: Record<string, ActionDef>,
  name: string,
  rawInput: unknown,
  request: RunRequest,
): Promise<Result<unknown>> {
  const action = actions[name];
  if (!action) return err("not_found", `Unknown action ${name}`);

  let input: unknown;
  try {
    input = Schema.decodeUnknownSync(action.input)(rawInput);
  } catch (error) {
    return err("invalid_input", error instanceof Error ? error.message : "invalid input");
  }

  if (action.auth === "session" && !request.actorId) {
    return err("unauthenticated", "Sign in required");
  }
  if (action.kind === "write" && !request.idempotencyKey) {
    return err("idempotency_required", "Writes require an idempotency key");
  }

  if (action.kind === "write" && request.idempotencyKey) {
    const existing = await pool.query("SELECT response FROM idempotency_keys WHERE key = $1", [
      request.idempotencyKey,
    ]);
    if (existing.rows[0]) return existing.rows[0].response as Result<unknown>;
  }

  const client = await pool.connect();
  try {
    if (action.kind === "write") await client.query("BEGIN");
    const changes: RecordChange[] = [];
    const result = await action.handler(
      {
        actorId: request.actorId,
        requestId: request.requestId,
        idempotencyKey: request.idempotencyKey,
        recordChange: (change) => {
          changes.push(change);
        },
      },
      input as never,
    );

    const auditId = randomUUID();
    await client.query(
      `INSERT INTO audit_log (id, at, actor_id, action, kind, input, result, idempotency_key, request_id)
       VALUES ($1, now(), $2, $3, $4, $5::jsonb, $6::jsonb, $7, $8)`,
      [
        auditId,
        request.actorId,
        action.name,
        action.kind,
        JSON.stringify(input),
        JSON.stringify(result),
        request.idempotencyKey,
        request.requestId,
      ],
    );
    for (const change of changes) {
      await client.query(
        `INSERT INTO record_changes (id, at, audit_id, table_name, record_id, op, before, after)
         VALUES ($1, now(), $2, $3, $4, $5, $6::jsonb, $7::jsonb)`,
        [
          randomUUID(),
          auditId,
          change.tableName,
          change.recordId,
          change.op,
          JSON.stringify(change.before),
          JSON.stringify(change.after),
        ],
      );
    }
    if (action.kind === "write" && request.idempotencyKey && result.ok) {
      await client.query(
        `INSERT INTO idempotency_keys (key, action, response, created_at) VALUES ($1, $2, $3::jsonb, now())`,
        [request.idempotencyKey, action.name, JSON.stringify(result)],
      );
    }
    if (action.kind === "write") await client.query("COMMIT");
    return result;
  } catch (error) {
    if (action.kind === "write") await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
