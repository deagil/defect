import { createHash, randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { Cause, Effect, Option } from "effect";
import { Sharding } from "effect/cluster";
import { WorkflowEngine } from "effect/workflow";
import { AppDb } from "../db/client.js";
import { auditLog, domainEvents, idempotencyKeys, permissionGrants, recordChanges } from "../db/platform-schema.js";
import {
  type ActionDef,
  type ActionRegistry,
  failure,
  findAction,
  type Prepared,
  type RunRequest,
  type WriteContext,
} from "./action.js";
import { canonicalJson, toJson } from "./json.js";
import { err, ok, type Result } from "./result.js";
import { type Executor, type RecordChange, trackWrites } from "./tracked-db.js";

function hashInput(input: unknown): string {
  return createHash("sha256")
    .update(canonicalJson(toJson(input)))
    .digest("hex");
}

function redact(action: ActionDef, value: unknown): unknown {
  const json = toJson(value);
  if (action.redact.length === 0 || !json || typeof json !== "object" || Array.isArray(json)) return json;
  return Object.fromEntries(
    Object.entries(json).map(([key, item]) => [key, action.redact.includes(key) ? "[redacted]" : item]),
  );
}

function auditRow(action: ActionDef, input: unknown, result: Result<unknown>, request: RunRequest) {
  return {
    id: randomUUID(),
    at: new Date(),
    actorId: request.actorId,
    action: action.name,
    kind: action.kind,
    input: redact(action, input),
    result: result.ok ? { ok: true, value: redact(action, result.value) } : result,
    idempotencyKey: request.idempotencyKey,
    requestId: request.requestId,
  };
}

const isPermitted = Effect.fn("isPermitted")(function* (action: ActionDef, request: RunRequest) {
  if (action.auth === "public") return true;
  if (!action.permission || !request.actorId) return false;
  if (request.grants) return request.grants.includes(action.permission);
  const db = yield* AppDb;
  const rows = yield* db
    .select({ permission: permissionGrants.permission })
    .from(permissionGrants)
    .where(and(eq(permissionGrants.actorId, request.actorId), eq(permissionGrants.permission, action.permission)))
    .limit(1);
  return rows.length > 0;
});

const runWrite = Effect.fn("runWrite")(function* (
  tx: Executor,
  action: ActionDef,
  prepared: Prepared<WriteContext>,
  request: RunRequest,
  key: string,
) {
  const actor = request.actorId ?? "";
  const inputHash = hashInput(prepared.input);

  // Simultaneous calls with the same key queue here, so the handler runs once.
  const lock = canonicalJson([actor, action.name, key]);
  yield* tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${lock}, 0))`);
  const [stored] = yield* tx
    .select()
    .from(idempotencyKeys)
    .where(
      and(eq(idempotencyKeys.actorId, actor), eq(idempotencyKeys.action, action.name), eq(idempotencyKeys.key, key)),
    );
  if (stored) {
    if (stored.inputHash !== inputHash) {
      return yield* failure("conflict", "This idempotency key was already used with different input");
    }
    // Anonymous callers share one key space, so a stored response could belong to someone else.
    if (request.actorId === null) return yield* failure("conflict", "This request was already processed");
    return stored.response;
  }

  const changes: RecordChange[] = [];
  const events: { name: string; payload: unknown }[] = [];
  const engine = yield* WorkflowEngine.WorkflowEngine;
  const value = yield* prepared.run({
    db: trackWrites(tx, changes),
    actorId: request.actorId,
    requestId: request.requestId,
    idempotencyKey: key,
    emit: (event, payload) => {
      if (!action.events.includes(event)) throw new Error(`${action.name} does not declare the event ${event}`);
      events.push({ name: event, payload });
    },
    // The engine saves the request with this transaction's connection, and servers only pick up
    // saved requests. Nothing can start before the commit, or at all after a rollback.
    startWorkflow: Effect.fnUntraced(function* (workflow, payload) {
      const executionId = yield* workflow.executionId(payload);
      yield* engine.execute(workflow, { executionId, payload, discard: true, detached: true }).pipe(Effect.orDie);
    }),
  });

  const audit = auditRow(action, prepared.input, ok(value), request);
  yield* tx.insert(auditLog).values(audit);
  if (changes.length > 0) {
    yield* tx.insert(recordChanges).values(
      changes.map((change) => ({
        ...change,
        id: randomUUID(),
        at: audit.at,
        auditId: audit.id,
        before: toJson(change.before),
        after: toJson(change.after),
      })),
    );
  }
  if (events.length > 0) {
    yield* tx.insert(domainEvents).values(
      events.map((event) => ({
        id: randomUUID(),
        at: audit.at,
        auditId: audit.id,
        name: event.name,
        payload: toJson(event.payload),
      })),
    );
  }
  yield* tx.insert(idempotencyKeys).values({
    actorId: actor,
    action: action.name,
    key,
    inputHash,
    // Stored redacted, so a replay of this key returns "[redacted]" for those fields.
    response: redact(action, value),
    createdAt: audit.at,
  });
  return value;
});

const perform = Effect.fn("perform")(function* (action: ActionDef, rawInput: unknown, request: RunRequest) {
  const db = yield* AppDb;
  if (!(yield* isPermitted(action, request))) {
    return yield* failure("forbidden", `Requires the ${action.permission} permission`);
  }
  if (action.kind === "read") {
    const prepared = yield* action.prepare(rawInput);
    return yield* db.transaction(
      (tx) => prepared.run({ db: tx, actorId: request.actorId, requestId: request.requestId }),
      { accessMode: "read only" },
    );
  }
  const prepared = yield* action.prepare(rawInput);
  const key = request.idempotencyKey;
  if (!key) return yield* failure("idempotency_required", "Writes require an idempotency key");
  const value = yield* db.transaction((tx) => runWrite(tx, action, prepared, request, key));
  // A workflow started in the transaction was announced before the commit, when it could not yet be
  // read. Ask again now. Runs owned by another server are found by its regular poll.
  const sharding = yield* Effect.serviceOption(Sharding.Sharding);
  if (Option.isSome(sharding)) yield* sharding.value.pollStorage;
  return value;
});

const badRequest = new Set(["invalid_input", "idempotency_required"]);

/**
 * The only way to run an action. Returns a result for every outcome, including unexpected
 * failures, which are logged here and reported to the caller as "internal".
 */
export const runAction = Effect.fn("runAction")(function* (
  actions: ActionRegistry,
  name: string,
  rawInput: unknown,
  request: RunRequest,
) {
  const action = findAction(actions, name);
  if (!action) return err("not_found", `Unknown action ${name}`);
  if (action.auth === "session" && !request.actorId) return err("unauthenticated", "Sign in required");

  const result: Result<unknown> = yield* perform(action, rawInput, request).pipe(
    Effect.map(ok),
    Effect.catchTag("ActionFailure", (error) => Effect.succeed(err(error.code, error.message))),
    Effect.catchCause((cause) =>
      Effect.logError(`action ${name} failed (request ${request.requestId})\n${Cause.pretty(cause)}`).pipe(
        Effect.as(err("internal", "Something went wrong")),
      ),
    ),
  );

  // Successful writes were audited inside their transaction. Everything else is recorded here.
  const rejectedEarly = !result.ok && badRequest.has(result.error.code);
  if (!rejectedEarly && (action.kind === "write" ? !result.ok : action.auditRead)) {
    const db = yield* AppDb;
    // Record the input as the action would see it, so unknown fields stay out of the log.
    const input = yield* action.prepare(rawInput).pipe(
      Effect.map((prepared) => prepared.input),
      Effect.orElseSucceed(() => rawInput),
    );
    yield* db
      .insert(auditLog)
      .values(auditRow(action, input, result, request))
      .pipe(
        Effect.catchCause((cause) =>
          Effect.logError(`could not audit ${name} (request ${request.requestId})\n${Cause.pretty(cause)}`),
        ),
      );
  }
  return result;
});
