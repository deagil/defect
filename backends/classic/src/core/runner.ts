import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import type { Database } from "../db/client.js";
import { auditLog, idempotencyKeys, recordChanges } from "../db/schema.js";
import type { ActionDef, Queryable, RecordChange, RunRequest } from "./action.js";
import { err, type Result } from "./result.js";

function isResult(value: unknown): value is Result<unknown> {
  return typeof value === "object" && value !== null && "ok" in value;
}

export async function runAction(
  db: Database,
  actions: Record<string, ActionDef>,
  name: string,
  rawInput: unknown,
  request: RunRequest,
): Promise<Result<unknown>> {
  const action = actions[name];
  if (!action) return err("not_found", `Unknown action ${name}`);

  const parsed = action.input.safeParse(rawInput);
  if (!parsed.success) {
    return err("invalid_input", parsed.error.message);
  }
  if (action.auth === "session" && !request.actorId) {
    return err("unauthenticated", "Sign in required");
  }
  if (action.kind === "write" && !request.idempotencyKey) {
    return err("idempotency_required", "Writes require an idempotency key");
  }

  if (action.kind === "write" && request.idempotencyKey) {
    const existing = await db
      .select()
      .from(idempotencyKeys)
      .where(eq(idempotencyKeys.key, request.idempotencyKey))
      .limit(1);
    const row = existing[0];
    if (row && isResult(row.response)) return row.response;
  }

  const execute = async (tx: Queryable): Promise<Result<unknown>> => {
    const changes: RecordChange[] = [];
    const result = await action.handler(
      {
        db: tx,
        actorId: request.actorId,
        requestId: request.requestId,
        idempotencyKey: request.idempotencyKey,
        recordChange: (change) => {
          changes.push(change);
        },
      },
      parsed.data,
    );

    const auditId = randomUUID();
    const at = new Date();
    await tx.insert(auditLog).values({
      id: auditId,
      at,
      actorId: request.actorId,
      action: action.name,
      kind: action.kind,
      input: parsed.data,
      result,
      idempotencyKey: request.idempotencyKey,
      requestId: request.requestId,
    });

    for (const change of changes) {
      await tx.insert(recordChanges).values({
        id: randomUUID(),
        at,
        auditId,
        tableName: change.tableName,
        recordId: change.recordId,
        op: change.op,
        before: change.before,
        after: change.after,
      });
    }

    if (action.kind === "write" && request.idempotencyKey && result.ok) {
      await tx.insert(idempotencyKeys).values({
        key: request.idempotencyKey,
        action: action.name,
        response: result,
        createdAt: at,
      });
    }

    return result;
  };

  if (action.kind === "write") {
    return db.transaction(async (tx) => execute(tx));
  }
  return execute(db);
}
