import { createHash, randomUUID } from "node:crypto";
import { and, eq, gt, isNull, or, sql } from "drizzle-orm";
import { Cause, Context, Data, Effect } from "effect";
// defect:feature workflows
import { Sharding } from "effect/cluster";
import { WorkflowEngine } from "effect/workflow";
// defect:end workflows
import { AppDb } from "../db/client.js";
import {
  actionLog,
  changeLog,
  eventLog,
  idempotencyKeys,
  permissionGrants,
  rolePermission,
  userRole,
  // defect:feature workflows
  workflowRuns,
  // defect:end workflows
} from "../db/platform-schema.js";
import { type ActionDef, type ActionRegistry, findAction, type Prepared, type RunRequest } from "./action.js";
import { CurrentActor, CurrentLink, CurrentRequest, Db, Effects, ReadDb, Sight } from "./context.js";
import { reportError } from "./errors.js";
import { Conflict, Forbidden, toAppError } from "./failures.js";
import { canonicalJson, toJson } from "./json.js";
import { log as writeLog } from "./log.js";
import { writeGuard } from "./field-access.js";
import { columnOf } from "./links.js";
import { refuseOverLimit } from "./rate-limit.js";
import { type Access, checkRecord, type LinkAccess, limitRows } from "./record-access.js";
import { hashSecret } from "./secret-link.js";
import type { Reach } from "./rules.js";
import { currentTraceId } from "./trace.js";
import { err, ok, type Result } from "./result.js";
// defect:multi-tenant
import { scopeToOrg } from "./tenancy.js";
// defect:end multi-tenant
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

/** An error's fields may repeat a redacted input. */
function redactedDetails(action: ActionDef, details: unknown): { details?: unknown } {
  return details === undefined ? {} : { details: redact(action, details) };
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
    // defect:multi-tenant
    orgId: request.orgId,
    // defect:end multi-tenant
    via: request.via,
    viaRef: request.viaRef ?? null,
    client: request.client ?? null,
    ip: request.ip ?? null,
    traceId: request.traceId ?? traceId,
    input: redact(action, input),
    result: result.ok
      ? { ok: true, value: redact(action, result.value) }
      : { ok: false, error: { ...result.error, ...redactedDetails(action, result.error.details) } },
    ok: result.ok,
    errorCode: result.ok ? null : result.error.code,
    durationMs: Math.round(performance.now() - startedAt),
    idempotencyKey: request.idempotencyKey,
    requestId: request.requestId,
  };
}

const isPermitted = Effect.fn("isPermitted")(function* (action: ActionDef, request: RunRequest) {
  const { access } = action;
  // The rules of a record are checked in the transaction, where the record is.
  if (access === "public" || access.kind !== "permission") return true;
  if (!request.actorId) return false;
  if (request.grants) return request.grants.includes(access.name);
  // defect:multi-tenant
  if (!request.orgId) return false;
  // defect:end multi-tenant
  const db = yield* AppDb;
  // From a role the person holds, or from a direct grant.
  const viaRole = db
    .select({ permission: rolePermission.permission })
    .from(userRole)
    .innerJoin(rolePermission, eq(rolePermission.roleId, userRole.roleId))
    // defect:single-tenant
    // .where(and(eq(userRole.userId, request.actorId), eq(rolePermission.permission, access.name)));
    // defect:end single-tenant
    // defect:multi-tenant
    .where(
      and(
        eq(userRole.orgId, request.orgId),
        eq(userRole.userId, request.actorId),
        eq(rolePermission.permission, access.name),
      ),
    );
  // defect:end multi-tenant
  const direct = db
    .select({ permission: permissionGrants.permission })
    .from(permissionGrants)
    // defect:single-tenant
    // .where(and(eq(permissionGrants.actorId, request.actorId), eq(permissionGrants.permission, access.name)));
    // defect:end single-tenant
    // defect:multi-tenant
    .where(
      and(
        eq(permissionGrants.orgId, request.orgId),
        eq(permissionGrants.actorId, request.actorId),
        eq(permissionGrants.permission, access.name),
      ),
    );
  // defect:end multi-tenant
  const rows = yield* viaRole.unionAll(direct).limit(1);
  return rows.length > 0;
});

/** A request, and the record of the link it came with. */
type Request = RunRequest & { link?: { table: string; id: string } };

/** The record an action is about, if it is about one. */
function recordId(access: Access, input: unknown, request: Request): string | null {
  if (access === "public") return null;
  if (access.kind === "link") return request.link?.id ?? null;
  if (access.kind !== "record") return null;
  return String(typeof input === "object" && input !== null ? Reflect.get(input, access.param) : "");
}

/** Finds the record a secret link is for. */
const followLink = Effect.fn("followLink")(function* (access: LinkAccess, request: RunRequest) {
  const { table, name } = access.rules;
  // defect:multi-tenant
  // The whole database, because the link is what says which organisation the call is in.
  // defect:end multi-tenant
  const db = yield* AppDb;
  if (!request.linkSecret) return null;
  const alive = access.expires ? columnOf(table, access.expires) : undefined;
  const [found] = yield* db
    .select({
      id: columnOf(table, "id"),
      // defect:multi-tenant
      orgId: columnOf(table, "orgId"),
      // defect:end multi-tenant
    })
    .from(table)
    .where(
      and(
        eq(columnOf(table, access.hash), hashSecret(request.linkSecret)),
        alive && or(isNull(alive), gt(alive, sql`now()`)),
      ),
    );
  if (!found) return null;
  const id = String(found.id);
  return {
    ...request,
    // defect:multi-tenant
    orgId: String(found.orgId),
    // defect:end multi-tenant
    link: { table: name, id },
    viaRef: `link:${name}:${id}`,
  };
});

/** What this call may touch, after checking the caller against the record the action is about. */
const reachOf = Effect.fn("reachOf")(function* (tx: Executor, action: ActionDef, input: unknown, request: Request) {
  const { access } = action;
  const asker = {
    id: request.actorId,
    grants: request.grants,
    link: request.link,
    // defect:multi-tenant
    orgId: request.orgId,
    // defect:end multi-tenant
  };
  const everyRow = access !== "public" && access.kind === "permission" ? access.everyRow : [];
  const id = recordId(access, input, request);
  if (id === null || access === "public" || !("ability" in access)) return { asker, everyRow };
  return { asker, everyRow, record: yield* checkRecord(tx, access.rules, access.ability, id, asker) };
});

/** The services every handler gets for one call. Writes get `Db` and `Effects` as well. */
function callContext(
  request: Request,
  raw: Executor,
  reach: Reach,
  idempotencyKey: string | null,
): Context.Context<never> {
  const base = Context.make(ReadDb, limitRows(raw, reach)).pipe(
    Context.add(Sight, { raw, reach }),
    Context.add(CurrentRequest, {
      id: request.requestId,
      actorId: request.actorId,
      // defect:multi-tenant
      orgId: request.orgId,
      // defect:end multi-tenant
      idempotencyKey,
    }),
  );
  if (request.link) return Context.add(base, CurrentLink, { id: request.link.id });
  // defect:multi-tenant
  if (request.actorId === null || request.orgId === null) return base;
  return Context.add(base, CurrentActor, { id: request.actorId, orgId: request.orgId });
  // defect:end multi-tenant
  // defect:single-tenant
  // if (request.actorId === null) return base;
  // return Context.add(base, CurrentActor, { id: request.actorId });
  // defect:end single-tenant
}

const runWrite = Effect.fn("runWrite")(function* <R>(
  tx: Executor,
  action: ActionDef<R>,
  prepared: Prepared<R>,
  request: Request,
  key: string,
  startedAt: number,
  secrets: Set<string>,
) {
  const actor = request.link ? `link:${request.link.table}:${request.link.id}` : (request.actorId ?? "");
  const inputHash = hashInput(prepared.input);

  // Simultaneous calls with the same key queue here, so the handler runs once.
  // defect:multi-tenant
  const org = request.orgId ?? "";
  const lock = canonicalJson([org, actor, action.name, key]);
  // defect:end multi-tenant
  // defect:single-tenant
  // const lock = canonicalJson([actor, action.name, key]);
  // defect:end single-tenant
  yield* tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${lock}, 0))`);
  const [stored] = yield* tx
    .select()
    .from(idempotencyKeys)
    .where(
      // defect:multi-tenant
      and(
        eq(idempotencyKeys.orgId, org),
        eq(idempotencyKeys.actorId, actor),
        eq(idempotencyKeys.action, action.name),
        eq(idempotencyKeys.key, key),
      ),
      // defect:end multi-tenant
      // defect:single-tenant
      // and(eq(idempotencyKeys.actorId, actor), eq(idempotencyKeys.action, action.name), eq(idempotencyKeys.key, key)),
      // defect:end single-tenant
    );
  if (stored) {
    if (stored.inputHash !== inputHash) {
      return yield* new Conflict({ message: "This idempotency key was already used with different input" });
    }
    // Anonymous callers share one key space, so a stored response could belong to someone else.
    if (actor === "") return yield* new Conflict({ message: "This request was already processed" });
    return stored.response;
  }

  const changes: RecordChange[] = [];
  const events: { name: string; payload: unknown }[] = [];
  // defect:feature workflows
  const engine = yield* WorkflowEngine.WorkflowEngine;
  const runs: { runId: string; workflow: string }[] = [];
  // defect:end workflows
  // defect:multi-tenant
  const raw = scopeToOrg(tx, request.orgId);
  // defect:end multi-tenant
  // defect:single-tenant
  // const raw = tx;
  // defect:end single-tenant
  const reach = yield* reachOf(raw, action, prepared.input, request);
  const db = trackWrites(limitRows(raw, reach), changes, secrets, writeGuard(raw, reach));
  const effects = Context.make(Effects, {
    emit: (event, payload) =>
      Effect.sync(() => {
        if (!action.events.includes(event)) throw new Error(`${action.name} does not declare the event ${event}`);
        events.push({ name: event, payload });
      }),
    // defect:feature workflows
    // The engine saves the request with this transaction's connection, and servers only pick up
    // saved requests. Nothing can start before the commit, or at all after a rollback.
    startWorkflow: (workflow, input) =>
      // defect:single-tenant
      // workflow.start(input).pipe(
      // defect:end single-tenant
      // defect:multi-tenant
      workflow.start(input, request.orgId).pipe(
        // defect:end multi-tenant
        Effect.provideService(WorkflowEngine.WorkflowEngine, engine),
        Effect.map((runId) => {
          runs.push({ runId, workflow: workflow.name });
        }),
      ),
    // defect:end workflows
  });
  const value = yield* prepared.run(
    Context.mergeAll(callContext(request, raw, reach, key), Context.make(Db, db), effects),
  );

  const log = logRow(action, prepared.input, ok(value), request, startedAt, yield* currentTraceId);
  yield* tx.insert(actionLog).values(log);
  if (changes.length > 0) {
    yield* tx.insert(changeLog).values(
      changes.map((change) => ({
        ...change,
        id: randomUUID(),
        createdAt: log.createdAt,
        actionLogId: log.id,
        // defect:multi-tenant
        orgId: log.orgId,
        // defect:end multi-tenant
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
        // defect:multi-tenant
        orgId: log.orgId,
        // defect:end multi-tenant
        name: event.name,
        payload: toJson(event.payload),
      })),
    );
  }
  // defect:feature workflows
  if (runs.length > 0) {
    // Steps of each run are logged as acting for the user this action was accountable to.
    yield* tx
      .insert(workflowRuns)
      .values(
        runs.map((run) => ({
          ...run,
          actorId: log.actorId,
          // defect:multi-tenant
          orgId: log.orgId,
          // defect:end multi-tenant
          actionLogId: log.id,
          createdAt: log.createdAt,
        })),
      )
      .onConflictDoNothing();
  }
  // defect:end workflows
  yield* tx.insert(idempotencyKeys).values({
    // defect:multi-tenant
    orgId: org,
    // defect:end multi-tenant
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

// defect:multi-tenant
/** For the rest of the transaction, Postgres itself keeps other organisations' rows out (`org-guard.ts`). */
const enterOrg = (tx: Executor, orgId: string | null) => tx.execute(sql`select defect.enter_org(${orgId}::text)`);
// defect:end multi-tenant

const perform = Effect.fn("perform")(function* <R>(
  action: ActionDef<R>,
  rawInput: unknown,
  request: Request,
  startedAt: number,
  secrets: Set<string>,
) {
  const db = yield* AppDb;
  if (!(yield* isPermitted(action, request))) {
    const name = action.access !== "public" && action.access.kind === "permission" ? action.access.name : "";
    return yield* new Forbidden({ message: `Requires the ${name} permission` });
  }
  if (action.kind === "read") {
    const prepared = yield* action.prepare(rawInput);
    const within = (raw: Executor) =>
      Effect.flatMap(reachOf(raw, action, prepared.input, request), (reach) =>
        prepared.run(callContext(request, raw, reach, null)),
      );
    // defect:multi-tenant
    const work = (tx: Executor) => Effect.andThen(enterOrg(tx, request.orgId), within(scopeToOrg(tx, request.orgId)));
    // defect:end multi-tenant
    // defect:single-tenant
    // const work = within;
    // defect:end single-tenant
    return yield* refuseLarge(action, yield* db.transaction(work, { accessMode: "read only" }));
  }
  const prepared = yield* action.prepare(rawInput);
  const key = request.idempotencyKey;
  if (!key) return yield* new KeyRequired();
  const writing = (tx: Executor) => runWrite(tx, action, prepared, request, key, startedAt, secrets);
  // defect:multi-tenant
  const work = (tx: Executor) => Effect.andThen(enterOrg(tx, request.orgId), writing(tx));
  // defect:end multi-tenant
  // defect:single-tenant
  // const work = writing;
  // defect:end single-tenant
  const value = yield* db.transaction(work);
  // defect:feature workflows
  // A workflow started in the transaction was announced before the commit, when it could not yet be
  // read. Ask again now. Runs owned by another server are found by its regular poll.
  const sharding = yield* Effect.serviceOption(Sharding.Sharding);
  if (sharding._tag === "Some") yield* sharding.value.pollStorage;
  // defect:end workflows
  return value;
});

/** How a caller can get less out of a read, going by its inputs. */
function howToNarrow({ input: { fields } }: ActionDef): string {
  if ("limit" in fields)
    return `Ask for fewer with limit${"cursor" in fields ? ", then for the rest with cursor" : ""}.`;
  const names = Object.keys(fields);
  return names.length > 0 ? `Ask for less with ${names.join(", ")}.` : "This action has no input to ask for less with.";
}

const kb = (bytes: number) => `${Math.ceil(bytes / 1024)} KB`;

/** Too much would flood an agent's context. It is refused, because a result cut short looks complete. */
const refuseLarge = Effect.fnUntraced(function* (action: ActionDef, value: unknown) {
  const limit = action.maxResultBytes;
  const size = Buffer.byteLength(JSON.stringify(value) ?? "");
  if (limit === null || size <= limit) return value;
  return yield* new ResultTooLarge({
    message: `The result is ${kb(size)}, and ${action.name} returns ${kb(limit)} at most. ${howToNarrow(action)}`,
  });
});

/** A read found more than it may return. */
class ResultTooLarge extends Data.TaggedError("ResultTooLarge")<{ message: string }> {}

/** A write came without an idempotency key. */
class KeyRequired extends Data.TaggedError("KeyRequired")<{}> {}

const badRequest = new Set<string>(["invalid_input", "idempotency_required"]);

/**
 * The only way to run an action. Returns a result for every outcome, including unexpected
 * failures, which are logged here and reported to the caller as "internal". Every call writes one
 * JSON log line, without its input or output, and runs in an "action <name>" span.
 */
export const runAction = <R>(actions: ActionRegistry<R>, name: string, rawInput: unknown, request: RunRequest) =>
  Effect.gen(function* () {
    const startedAt = performance.now();
    const result = yield* run(actions, name, rawInput, request, startedAt);
    yield* Effect.annotateCurrentSpan({
      "defect.ok": result.ok,
      ...(result.ok ? {} : { "defect.error_code": result.error.code }),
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
    Effect.annotateLogs({ action: name, requestId: request.requestId }),
    Effect.withSpan(`action ${name}`, {
      attributes: { "defect.action": name, "defect.via": request.via, "defect.request_id": request.requestId },
    }),
  );

const run = Effect.fnUntraced(function* <R>(
  actions: ActionRegistry<R>,
  name: string,
  rawInput: unknown,
  received: RunRequest,
  startedAt: number,
) {
  const action = findAction(actions, name);
  if (!action) return err("not_found", `Unknown action ${name}`);
  if (action.auth === "session" && !received.actorId) return err("unauthenticated", "Sign in required");
  // Before anything else is looked up, so guessing at secret links is limited too.
  const refused = yield* refuseOverLimit(action, received);
  if (refused) return { ok: false as const, error: refused };
  const { access } = action;
  const request =
    access !== "public" && access.kind === "link" ? yield* Effect.orDie(followLink(access, received)) : received;
  if (!request) return err("not_found", "This link does not work. It may have expired or been replaced.");
  if (action.sessionOnly && request.credential !== "session") {
    return err("forbidden", "Only someone signed in to the app itself can do this, not an access token or a workflow");
  }
  // defect:multi-tenant
  if (action.auth === "session" && !request.orgId) {
    return err("forbidden", "Choose an organisation you belong to: set it active, or name it in x-defect-org");
  }
  // defect:end multi-tenant

  // Redacted input fields and sensitive column values, kept out of any error report.
  const secrets = redactedValues(action, rawInput);
  const traceId = yield* currentTraceId;
  const result: Result<unknown> = yield* perform(action, rawInput, request, startedAt, secrets).pipe(
    Effect.map(ok),
    Effect.catch((error) => {
      if (error instanceof KeyRequired) {
        return Effect.succeed(err("idempotency_required", "Writes require an idempotency key"));
      }
      if (error instanceof ResultTooLarge) return Effect.succeed(err("result_too_large", error.message));
      const refusal = toAppError(error, action.errors);
      // Not declared, such as a failed query. Below, it is reported and becomes "internal".
      return refusal ? Effect.succeed({ ok: false as const, error: refusal }) : Effect.fail(error);
    }),
    Effect.catchCause((cause) =>
      // After the rollback, so the report survives it.
      Effect.promise(() =>
        reportError({
          source: "action",
          sourceRef: name,
          requestId: request.requestId,
          traceId,
          // defect:multi-tenant
          orgId: request.orgId,
          // defect:end multi-tenant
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
