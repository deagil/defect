import { createHash, randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import type { PoolClient } from "pg";
import type { Database, Executor } from "../db/client.js";
import {
  actionLog,
  changeLog,
  eventLog,
  idempotencyKeys,
  permissionGrants,
  rolePermission,
  userRole,
  // dstack:feature workflows
  workflowRuns,
  // dstack:end workflows
} from "../db/platform-schema.js";
import {
  type ActionDef,
  type ActionRegistry,
  findAction,
  type Prepared,
  type ReadContext,
  type RunRequest,
  type WriteContext,
} from "./action.js";
import { reportError } from "./errors.js";
import { canonicalJson, toJson } from "./json.js";
import { log as writeLog } from "./log.js";
import { err, ok, type Result } from "./result.js";
import { currentTraceId, span } from "./trace.js";
import { type RecordChange, trackWrites } from "./tracked-db.js";
// dstack:feature workflows
import { enqueueWorkflow } from "./workflow.js";
// dstack:end workflows

/** Carries a handler's error result out of the transaction so that its writes roll back. */
class Rollback extends Error {
  constructor(readonly result: Result<unknown>) {
    super("action returned an error");
  }
}

function redactedValues(action: ActionDef, input: unknown): Set<string> {
  const values = new Set<string>();
  if (!input || typeof input !== "object") return values;
  for (const field of action.redact) {
    const value: unknown = Reflect.get(input, field);
    if (typeof value === "string") values.add(value);
    else if (value != null) values.add(JSON.stringify(value));
  }
  return values;
}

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

/** The user accountable for a call: the signed-in caller over HTTP and MCP, or whoever the caller names. */
export function accountableUser(request: RunRequest): string | null {
  if (request.onBehalfOf !== undefined) return request.onBehalfOf;
  return request.via === "http" || request.via === "mcp" ? request.actorId : null;
}

function logRow(action: ActionDef, input: unknown, result: Result<unknown>, request: RunRequest, startedAt: number) {
  return {
    id: randomUUID(),
    createdAt: new Date(),
    action: action.name,
    kind: action.kind,
    actorId: accountableUser(request),
    via: request.via,
    viaRef: request.viaRef ?? null,
    client: request.client ?? null,
    ip: request.ip ?? null,
    traceId: request.traceId ?? currentTraceId(),
    input: redact(action, input),
    result: result.ok ? { ok: true, value: redact(action, result.value) } : result,
    ok: result.ok,
    errorCode: result.ok ? null : result.error.code,
    durationMs: Math.round(performance.now() - startedAt),
    idempotencyKey: request.idempotencyKey,
    requestId: request.requestId,
  };
}

async function isPermitted(db: Database, action: ActionDef, request: RunRequest): Promise<boolean> {
  if (action.auth === "public") return true;
  if (!action.permission || !request.actorId) return false;
  if (request.grants) return request.grants.includes(action.permission);
  // From a role the person holds, or from a direct grant.
  const viaRole = db
    .select({ permission: rolePermission.permission })
    .from(userRole)
    .innerJoin(rolePermission, eq(rolePermission.roleId, userRole.roleId))
    .where(and(eq(userRole.userId, request.actorId), eq(rolePermission.permission, action.permission)));
  const direct = db
    .select({ permission: permissionGrants.permission })
    .from(permissionGrants)
    .where(and(eq(permissionGrants.actorId, request.actorId), eq(permissionGrants.permission, action.permission)));
  const rows = await viaRole.unionAll(direct).limit(1);
  return rows.length > 0;
}

async function runRead(db: Database, prepared: Prepared<ReadContext>, request: RunRequest) {
  return db.transaction((tx) => prepared.run({ db: tx, actorId: request.actorId, requestId: request.requestId }), {
    accessMode: "read only",
  });
}

async function runWrite(
  client: PoolClient,
  action: ActionDef,
  prepared: Prepared<WriteContext>,
  request: RunRequest,
  key: string,
  startedAt: number,
  secrets: Set<string>,
): Promise<Result<unknown>> {
  const { input } = prepared;
  const tx: Executor = drizzle({ client });
  const actor = request.actorId ?? "";
  const inputHash = hashInput(input);

  // Simultaneous calls with the same key queue here, so the handler runs once.
  const lock = canonicalJson([actor, action.name, key]);
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${lock}, 0))`);
  const [stored] = await tx
    .select()
    .from(idempotencyKeys)
    .where(
      and(eq(idempotencyKeys.actorId, actor), eq(idempotencyKeys.action, action.name), eq(idempotencyKeys.key, key)),
    );
  if (stored) {
    if (stored.inputHash !== inputHash) {
      return err("conflict", "This idempotency key was already used with different input");
    }
    // Anonymous callers share one key space, so a stored response could belong to someone else.
    if (request.actorId === null) return err("conflict", "This request was already processed");
    return ok(stored.response);
  }

  const changes: RecordChange[] = [];
  const events: { name: string; payload: unknown }[] = [];
  // dstack:feature workflows
  const workflows: { name: string; id: string; input: unknown }[] = [];
  // dstack:end workflows
  const result = await prepared.run({
    db: trackWrites(tx, changes, secrets),
    actorId: request.actorId,
    requestId: request.requestId,
    idempotencyKey: key,
    emit: (event, payload) => {
      if (!action.events.includes(event)) throw new Error(`${action.name} does not declare the event ${event}`);
      events.push({ name: event, payload });
    },
    // dstack:feature workflows
    startWorkflow: (workflow, workflowInput) => {
      workflows.push({
        name: workflow.name,
        id: `${workflow.name}:${workflow.key(workflowInput)}`,
        input: workflowInput,
      });
    },
    // dstack:end workflows
  });
  if (!result.ok) throw new Rollback(result);

  const log = logRow(action, input, result, request, startedAt);
  await tx.insert(actionLog).values(log);
  if (changes.length > 0) {
    await tx.insert(changeLog).values(
      changes.map((change) => ({
        ...change,
        id: randomUUID(),
        createdAt: log.createdAt,
        actionLogId: log.id,
        before: toJson(change.before),
        after: toJson(change.after),
      })),
    );
  }
  if (events.length > 0) {
    await tx.insert(eventLog).values(
      events.map((event) => ({
        id: randomUUID(),
        createdAt: log.createdAt,
        actionLogId: log.id,
        name: event.name,
        payload: toJson(event.payload),
      })),
    );
  }
  // dstack:feature workflows
  if (workflows.length > 0) {
    // Steps of each run are logged as acting for the user this action was accountable to.
    await tx
      .insert(workflowRuns)
      .values(
        workflows.map((workflow) => ({
          runId: workflow.id,
          workflow: workflow.name,
          actorId: log.actorId,
          actionLogId: log.id,
          createdAt: log.createdAt,
        })),
      )
      .onConflictDoNothing();
  }
  for (const workflow of workflows) await enqueueWorkflow(client, workflow);
  // dstack:end workflows
  await tx.insert(idempotencyKeys).values({
    actorId: actor,
    action: action.name,
    key,
    inputHash,
    // Stored redacted, so a replay of this key returns "[redacted]" for those fields.
    response: redact(action, result.value),
    createdAt: log.createdAt,
  });
  return result;
}

async function inTransaction<T>(db: Database, work: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await db.$client.connect();
  let broken: Error | undefined;
  try {
    await client.query("BEGIN");
    const value = await work(client);
    await client.query("COMMIT");
    return value;
  } catch (error) {
    await client.query("ROLLBACK").catch((cause: unknown) => {
      broken = new Error("rollback failed", { cause });
    });
    throw error;
  } finally {
    client.release(broken);
  }
}

/**
 * The only way to run an action. Returns a result for every outcome, including unexpected
 * failures, which are logged here and reported to the caller as "internal". Every call writes one
 * JSON log line, without its input or output, and runs in an "action <name>" span.
 */
export async function runAction(
  db: Database,
  actions: ActionRegistry,
  name: string,
  rawInput: unknown,
  request: RunRequest,
): Promise<Result<unknown>> {
  const startedAt = performance.now();
  const attributes = { "dstack.action": name, "dstack.via": request.via, "dstack.request_id": request.requestId };
  const result = await span(`action ${name}`, attributes, async (annotate) => {
    const outcome = await run(db, actions, name, rawInput, request, startedAt);
    annotate({ "dstack.ok": outcome.ok, "dstack.error_code": outcome.ok ? undefined : outcome.error.code });
    return outcome;
  });
  writeLog(result.ok ? "info" : "warn", "action", {
    action: name,
    via: request.via,
    requestId: request.requestId,
    ok: result.ok,
    errorCode: result.ok ? undefined : result.error.code,
    durationMs: Math.round(performance.now() - startedAt),
    traceId: currentTraceId() ?? undefined,
  });
  return result;
}

async function run(
  db: Database,
  actions: ActionRegistry,
  name: string,
  rawInput: unknown,
  request: RunRequest,
  startedAt: number,
): Promise<Result<unknown>> {
  const action = findAction(actions, name);
  if (!action) return err("not_found", `Unknown action ${name}`);
  if (action.auth === "session" && !request.actorId) return err("unauthenticated", "Sign in required");

  const key = request.idempotencyKey;
  let input = rawInput;
  let result: Result<unknown>;
  // Redacted input fields and sensitive column values, kept out of any error report.
  const secrets = redactedValues(action, rawInput);
  try {
    if (!(await isPermitted(db, action, request))) {
      // Record the input as the action would see it, so unknown fields stay out of the log.
      const prepared = action.prepare(rawInput);
      if (prepared.ok) input = prepared.input;
      result = err("forbidden", `Requires the ${action.permission} permission`);
    } else if (action.kind === "read") {
      const prepared = action.prepare(rawInput);
      if (!prepared.ok) return err("invalid_input", prepared.message);
      input = prepared.input;
      result = await runRead(db, prepared, request);
    } else {
      const prepared = action.prepare(rawInput);
      if (!prepared.ok) return err("invalid_input", prepared.message);
      if (!key) return err("idempotency_required", "Writes require an idempotency key");
      input = prepared.input;
      result = await inTransaction(db, (client) =>
        runWrite(client, action, prepared, request, key, startedAt, secrets),
      );
    }
  } catch (error) {
    if (error instanceof Rollback) {
      result = error.result;
    } else {
      // After the rollback, so the report survives it.
      await reportError({
        source: "action",
        sourceRef: action.name,
        requestId: request.requestId,
        traceId: currentTraceId(),
        error,
        secrets,
      });
      result = err("internal", "Something went wrong");
    }
  }

  // Successful writes were logged inside their transaction. Everything else is recorded here.
  // Rejected input is not recorded.
  const rejectedEarly =
    !result.ok && (result.error.code === "invalid_input" || result.error.code === "idempotency_required");
  if (!rejectedEarly && (action.kind === "write" ? !result.ok : action.auditRead)) {
    await db
      .insert(actionLog)
      .values(logRow(action, input, result, request, startedAt))
      .catch((error: unknown) => {
        writeLog("error", "could not write the action log", {
          action: action.name,
          requestId: request.requestId,
          error,
        });
      });
  }
  return result;
}
