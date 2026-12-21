import { createHash, randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { Cause, Effect } from "effect";
// dstack:feature workflows
import { Sharding } from "effect/cluster";
import { WorkflowEngine } from "effect/workflow";
// dstack:end workflows
import { AppDb } from "../db/client.js";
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
  failure,
  findAction,
  type Prepared,
  type RunRequest,
  type WriteContext,
} from "./action.js";
import { reportError } from "./errors.js";
import { canonicalJson, toJson } from "./json.js";
import { log as writeLog } from "./log.js";
import { currentTraceId } from "./trace.js";
import { err, ok, type Result } from "./result.js";
// dstack:multi-tenant
import { scopeToOrg } from "./tenancy.js";
// dstack:end multi-tenant
import { type Executor, type RecordChange, trackWrites } from "./tracked-db.js";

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

function logRow(
  action: ActionDef,
  input: unknown,
  result: Result<unknown>,
  request: RunRequest,
  startedAt: number,
  traceId: string | null,
) {
  return {
    id: randomUUID(),
    createdAt: new Date(),
    action: action.name,
    kind: action.kind,
    actorId: accountableUser(request),
    // dstack:multi-tenant
    orgId: request.orgId,
    // dstack:end multi-tenant
    via: request.via,
    viaRef: request.viaRef ?? null,
    client: request.client ?? null,
    ip: request.ip ?? null,
    traceId: request.traceId ?? traceId,
    input: redact(action, input),
    result: result.ok ? { ok: true, value: redact(action, result.value) } : result,
    ok: result.ok,
    errorCode: result.ok ? null : result.error.code,
    durationMs: Math.round(performance.now() - startedAt),
    idempotencyKey: request.idempotencyKey,
    requestId: request.requestId,
  };
}

const isPermitted = Effect.fn("isPermitted")(function* (action: ActionDef, request: RunRequest) {
  if (action.auth === "public") return true;
  if (!action.permission || !request.actorId) return false;
  if (request.grants) return request.grants.includes(action.permission);
  // dstack:multi-tenant
  if (!request.orgId) return false;
  // dstack:end multi-tenant
  const db = yield* AppDb;
  // From a role the person holds, or from a direct grant.
  const viaRole = db
    .select({ permission: rolePermission.permission })
    .from(userRole)
    .innerJoin(rolePermission, eq(rolePermission.roleId, userRole.roleId))
    // dstack:single-tenant
    // .where(and(eq(userRole.userId, request.actorId), eq(rolePermission.permission, action.permission)));
    // dstack:end single-tenant
    // dstack:multi-tenant
    .where(
      and(
        eq(userRole.orgId, request.orgId),
        eq(userRole.userId, request.actorId),
        eq(rolePermission.permission, action.permission),
      ),
    );
  // dstack:end multi-tenant
  const direct = db
    .select({ permission: permissionGrants.permission })
    .from(permissionGrants)
    // dstack:single-tenant
    // .where(and(eq(permissionGrants.actorId, request.actorId), eq(permissionGrants.permission, action.permission)));
    // dstack:end single-tenant
    // dstack:multi-tenant
    .where(
      and(
        eq(permissionGrants.orgId, request.orgId),
        eq(permissionGrants.actorId, request.actorId),
        eq(permissionGrants.permission, action.permission),
      ),
    );
  // dstack:end multi-tenant
  const rows = yield* viaRole.unionAll(direct).limit(1);
  return rows.length > 0;
});

const runWrite = Effect.fn("runWrite")(function* (
  tx: Executor,
  action: ActionDef,
  prepared: Prepared<WriteContext>,
  request: RunRequest,
  key: string,
  startedAt: number,
  secrets: Set<string>,
) {
  const actor = request.actorId ?? "";
  const inputHash = hashInput(prepared.input);

  // Simultaneous calls with the same key queue here, so the handler runs once.
  // dstack:multi-tenant
  const org = request.orgId ?? "";
  const lock = canonicalJson([org, actor, action.name, key]);
  // dstack:end multi-tenant
  // dstack:single-tenant
  // const lock = canonicalJson([actor, action.name, key]);
  // dstack:end single-tenant
  yield* tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${lock}, 0))`);
  const [stored] = yield* tx
    .select()
    .from(idempotencyKeys)
    .where(
      // dstack:multi-tenant
      and(
        eq(idempotencyKeys.orgId, org),
        eq(idempotencyKeys.actorId, actor),
        eq(idempotencyKeys.action, action.name),
        eq(idempotencyKeys.key, key),
      ),
      // dstack:end multi-tenant
      // dstack:single-tenant
      // and(eq(idempotencyKeys.actorId, actor), eq(idempotencyKeys.action, action.name), eq(idempotencyKeys.key, key)),
      // dstack:end single-tenant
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
  // dstack:feature workflows
  const engine = yield* WorkflowEngine.WorkflowEngine;
  const runs: { runId: string; workflow: string }[] = [];
  // dstack:end workflows
  const value = yield* prepared.run({
    // dstack:multi-tenant
    db: trackWrites(scopeToOrg(tx, request.orgId), changes, secrets),
    orgId: request.orgId,
    // dstack:end multi-tenant
    // dstack:single-tenant
    // db: trackWrites(tx, changes, secrets),
    // dstack:end single-tenant
    actorId: request.actorId,
    requestId: request.requestId,
    idempotencyKey: key,
    emit: (event, payload) => {
      if (!action.events.includes(event)) throw new Error(`${action.name} does not declare the event ${event}`);
      events.push({ name: event, payload });
    },
    // dstack:feature workflows
    // The engine saves the request with this transaction's connection, and servers only pick up
    // saved requests. Nothing can start before the commit, or at all after a rollback.
    startWorkflow: (workflow, input) =>
      // dstack:single-tenant
      // workflow.start(input).pipe(
      // dstack:end single-tenant
      // dstack:multi-tenant
      workflow.start(input, request.orgId).pipe(
        // dstack:end multi-tenant
        Effect.provideService(WorkflowEngine.WorkflowEngine, engine),
        Effect.map((runId) => {
          runs.push({ runId, workflow: workflow.name });
        }),
      ),
    // dstack:end workflows
  });

  const log = logRow(action, prepared.input, ok(value), request, startedAt, yield* currentTraceId);
  yield* tx.insert(actionLog).values(log);
  if (changes.length > 0) {
    yield* tx.insert(changeLog).values(
      changes.map((change) => ({
        ...change,
        id: randomUUID(),
        createdAt: log.createdAt,
        actionLogId: log.id,
        // dstack:multi-tenant
        orgId: log.orgId,
        // dstack:end multi-tenant
        before: toJson(change.before),
        after: toJson(change.after),
      })),
    );
  }
  if (events.length > 0) {
    yield* tx.insert(eventLog).values(
      events.map((event) => ({
        id: randomUUID(),
        createdAt: log.createdAt,
        actionLogId: log.id,
        // dstack:multi-tenant
        orgId: log.orgId,
        // dstack:end multi-tenant
        name: event.name,
        payload: toJson(event.payload),
      })),
    );
  }
  // dstack:feature workflows
  if (runs.length > 0) {
    // Steps of each run are logged as acting for the user this action was accountable to.
    yield* tx
      .insert(workflowRuns)
      .values(
        runs.map((run) => ({
          ...run,
          actorId: log.actorId,
          // dstack:multi-tenant
          orgId: log.orgId,
          // dstack:end multi-tenant
          actionLogId: log.id,
          createdAt: log.createdAt,
        })),
      )
      .onConflictDoNothing();
  }
  // dstack:end workflows
  yield* tx.insert(idempotencyKeys).values({
    // dstack:multi-tenant
    orgId: org,
    // dstack:end multi-tenant
    actorId: actor,
    action: action.name,
    key,
    inputHash,
    // Stored redacted, so a replay of this key returns "[redacted]" for those fields.
    response: redact(action, value),
    createdAt: log.createdAt,
  });
  return value;
});

const perform = Effect.fn("perform")(function* (
  action: ActionDef,
  rawInput: unknown,
  request: RunRequest,
  startedAt: number,
  secrets: Set<string>,
) {
  const db = yield* AppDb;
  if (!(yield* isPermitted(action, request))) {
    return yield* failure("forbidden", `Requires the ${action.permission} permission`);
  }
  if (action.kind === "read") {
    const prepared = yield* action.prepare(rawInput);
    return yield* db.transaction(
      // dstack:multi-tenant
      (tx) =>
        prepared.run({
          db: scopeToOrg(tx, request.orgId),
          actorId: request.actorId,
          orgId: request.orgId,
          requestId: request.requestId,
        }),
      // dstack:end multi-tenant
      // dstack:single-tenant
      // (tx) => prepared.run({ db: tx, actorId: request.actorId, requestId: request.requestId }),
      // dstack:end single-tenant
      { accessMode: "read only" },
    );
  }
  const prepared = yield* action.prepare(rawInput);
  const key = request.idempotencyKey;
  if (!key) return yield* failure("idempotency_required", "Writes require an idempotency key");
  const value = yield* db.transaction((tx) => runWrite(tx, action, prepared, request, key, startedAt, secrets));
  // dstack:feature workflows
  // A workflow started in the transaction was announced before the commit, when it could not yet be
  // read. Ask again now. Runs owned by another server are found by its regular poll.
  const sharding = yield* Effect.serviceOption(Sharding.Sharding);
  if (sharding._tag === "Some") yield* sharding.value.pollStorage;
  // dstack:end workflows
  return value;
});

const badRequest = new Set(["invalid_input", "idempotency_required"]);

/**
 * The only way to run an action. Returns a result for every outcome, including unexpected
 * failures, which are logged here and reported to the caller as "internal". Every call writes one
 * JSON log line, without its input or output, and runs in an "action <name>" span.
 */
export const runAction = (actions: ActionRegistry, name: string, rawInput: unknown, request: RunRequest) =>
  Effect.gen(function* () {
    const startedAt = performance.now();
    const result = yield* run(actions, name, rawInput, request, startedAt);
    yield* Effect.annotateCurrentSpan({
      "dstack.ok": result.ok,
      ...(result.ok ? {} : { "dstack.error_code": result.error.code }),
    });
    const traceId = yield* currentTraceId;
    yield* Effect.sync(() =>
      writeLog(result.ok ? "info" : "warn", "action", {
        action: name,
        via: request.via,
        requestId: request.requestId,
        ok: result.ok,
        errorCode: result.ok ? undefined : result.error.code,
        durationMs: Math.round(performance.now() - startedAt),
        traceId: traceId ?? undefined,
      }),
    );
    return result;
  }).pipe(
    Effect.withSpan(`action ${name}`, {
      attributes: { "dstack.action": name, "dstack.via": request.via, "dstack.request_id": request.requestId },
    }),
  );

const run = Effect.fnUntraced(function* (
  actions: ActionRegistry,
  name: string,
  rawInput: unknown,
  request: RunRequest,
  startedAt: number,
) {
  const action = findAction(actions, name);
  if (!action) return err("not_found", `Unknown action ${name}`);
  if (action.auth === "session" && !request.actorId) return err("unauthenticated", "Sign in required");
  // dstack:multi-tenant
  if (action.auth === "session" && !request.orgId) {
    return err("forbidden", "Choose an organisation you belong to: set it active, or name it in x-dstack-org");
  }
  // dstack:end multi-tenant

  // Redacted input fields and sensitive column values, kept out of any error report.
  const secrets = redactedValues(action, rawInput);
  const traceId = yield* currentTraceId;
  const result: Result<unknown> = yield* perform(action, rawInput, request, startedAt, secrets).pipe(
    Effect.map(ok),
    Effect.catchTag("ActionFailure", (error) => Effect.succeed(err(error.code, error.message))),
    Effect.catchCause((cause) =>
      // After the rollback, so the report survives it.
      Effect.promise(() =>
        reportError({
          source: "action",
          sourceRef: name,
          requestId: request.requestId,
          traceId,
          // dstack:multi-tenant
          orgId: request.orgId,
          // dstack:end multi-tenant
          error: Cause.squash(cause),
          secrets,
        }),
      ).pipe(Effect.as(err("internal", "Something went wrong"))),
    ),
  );

  // Successful writes were logged inside their transaction. Everything else is recorded here.
  const rejectedEarly = !result.ok && badRequest.has(result.error.code);
  if (!rejectedEarly && (action.kind === "write" ? !result.ok : action.auditRead)) {
    const db = yield* AppDb;
    // Record the input as the action would see it, so unknown fields stay out of the log.
    const input = yield* action.prepare(rawInput).pipe(
      Effect.map((prepared) => prepared.input),
      Effect.orElseSucceed(() => rawInput),
    );
    yield* db
      .insert(actionLog)
      .values(logRow(action, input, result, request, startedAt, yield* currentTraceId))
      .pipe(
        Effect.catchCause((cause) =>
          Effect.sync(() =>
            writeLog("error", "could not write the action log", {
              action: name,
              requestId: request.requestId,
              cause: Cause.pretty(cause),
            }),
          ),
        ),
      );
  }
  return result;
});
