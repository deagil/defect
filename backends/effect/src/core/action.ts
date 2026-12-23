import type { EffectDrizzleQueryError } from "drizzle-orm/effect-core";
import { type Context, Effect, type Layer, Schema } from "effect";
import type { databaseLayer } from "../db/client.js";
import type { Via } from "../db/platform-schema.js";
import type { CallServices, CurrentActor, CurrentLink, CurrentRequest, Db, Effects, ReadDb, Sight } from "./context.js";
import { assertDistinct, type ErrorClass, type Forbidden, InvalidInput } from "./failures.js";
import { toJson } from "./json.js";
import { checkRoute, checkRoutes, parseRoute, type PathParams, type Route } from "./route.js";
import { checkRateLimit, type RateLimit } from "./rate-limit.js";
import type { Access, RecordAccess } from "./record-access.js";
import { MAX_RESULT_BYTES } from "./result.js";

type Kind = "read" | "write";
type Auth = "public" | "session" | "link";
type AuthOf<X> = X extends "public" ? "public" : X extends { kind: "link" } ? "link" : "session";
type Codec = Schema.ConstraintCodec<unknown, unknown>;
/** An input is a struct, because its fields are spread over the path, the query and the body. */
type InputCodec = Codec & { readonly fields: Schema.Struct.Fields };

/** What the runner provides to a handler, by the kind of action and who may call it. */
type Provided<K extends Kind, A extends Auth> =
  | ReadDb
  | CurrentRequest
  | Sight
  | (K extends "write" ? Db | Effects : never)
  | (A extends "session" ? CurrentActor : never)
  | (A extends "link" ? CurrentLink : never);

/** The database without the call's transaction or its change log. Never for handlers. */
type RawDatabase = Layer.Success<ReturnType<typeof databaseLayer>>;

/** Services this action may not use, such as `Db` in a read. */
type Missing<K extends Kind, A extends Auth, S> = Extract<S, Exclude<CallServices, Provided<K, A>> | RawDatabase>;

/**
 * Failures a handler may have without declaring them. The first two can come from the runner in any
 * action. A failed query is never the caller's fault, and reaches them as "internal".
 */
type Undeclared = InvalidInput | Forbidden | EffectDrizzleQueryError;

/**
 * Usually a generator function, which `defineAction` wraps in `Effect.fn(name)`. A handler that
 * yields nothing may instead return an Effect, which runs in a span with the same name.
 * `Y` is everything it yields, which says what services it uses. `S` is the same for an Effect.
 */
export type Handler<I extends Codec, O extends Codec, E, Y, S> = (
  input: I["Type"],
) => Generator<Y, O["Type"], never> | Effect.Effect<O["Type"], E | Undeclared, S>;

type Yieldable<E> = Effect.Effect<unknown, E | Undeclared, unknown>;

/** What a person reads while the assistant runs an action, and once it has: "Listing files", "Listed files". */
export type ActionLabel = { running: string; done: string };

export type ActionSpec<
  H extends Route,
  I extends InputCodec,
  O extends Codec,
  K extends Kind,
  X extends Access,
  E extends ErrorClass,
  Y,
  S,
> = {
  name: string;
  kind: K &
    ([Missing<K, AuthOf<X>, Effect.Services<Y> | S>] extends [never]
      ? unknown
      : { "this kind of action cannot use": Missing<K, AuthOf<X>, Effect.Services<Y> | S> });
  /**
   * Its address under `/api/v1`, such as `"POST /invoices/:invoiceId/approve"`. A read is a GET. Inputs
   * that are not in the path go in the query for GET and DELETE, and in the body otherwise.
   */
  http: H &
    (PathParams<H> extends keyof I["Type"]
      ? unknown
      : { "the input has no": Exclude<PathParams<H>, keyof I["Type"]> }) &
    (K extends "read"
      ? H extends `GET ${string}`
        ? unknown
        : "a read is a GET"
      : H extends `GET ${string}`
        ? "a write is not a GET"
        : unknown);
  /**
   * Who may run it: `"public"`, `permission("invoices.export")`, or a rule of the record it is about,
   * such as `invoiceAccess.edit("invoiceId")`.
   */
  access: X &
    (X extends RecordAccess<infer P> ? (P extends keyof I["Type"] ? unknown : { "the input has no": P }) : unknown);
  /**
   * Only for people signed in to the app itself, and not for access tokens, MCP clients or workflows.
   * For things a person should do by hand, such as deleting their account.
   */
  sessionOnly?: boolean;
  /**
   * `"hidden"` keeps it from MCP clients: it is not in their list of tools, and calling it is refused.
   * For administration, such as roles, that an agent should not do for someone. HTTP still has it.
   */
  mcp?: "hidden";
  /**
   * Whether it deletes or undoes something that cannot easily be brought back. MCP clients are told, and
   * may ask the person first. Without it, only a write with a `DELETE` route is.
   */
  destructive?: K extends "write" ? boolean : never;
  /** What the model and the API's readers are told. */
  description: string;
  /** Needed for every action the assistant and MCP clients can run. `pnpm generate` says which has none. */
  label?: ActionLabel;
  input: I;
  output: O;
  /**
   * Every way the action can say no that a caller could act on, as `Schema.TaggedError` classes.
   * A handler that fails with anything else does not compile. `InvalidInput` and `Forbidden` need no
   * declaring.
   */
  errors?: readonly E[];
  events?: readonly string[];
  /** Top-level input, output and error fields replaced with "[redacted]" in the logs and the stored replay response. */
  redact?: readonly string[];
  /**
   * How often one person may call it, or one IP address if nobody is signed in: `{ calls: 5, seconds: 60 }`.
   * These calls are counted apart from other actions. Without it they share the limit in
   * `src/rate-limit.ts`. `false` means no limit.
   */
  rateLimit?: RateLimit | false;
  /**
   * Refuses a larger result, as JSON, with `result_too_large`. Without it, a read may return 100 KB
   * (`MAX_RESULT_BYTES`). Only for reads, since a write has already happened by then.
   */
  maxResultBytes?: K extends "read" ? number : never;
  /** Reads are not audited unless this is true. Writes are always audited. */
  auditRead?: boolean;
  handler: Handler<I, O, E["Type"], Y, S>;
};

/** Valid input, bound to the handler that accepts it. The runner passes in the services of the call. */
export type Prepared<R> = {
  input: unknown;
  run: (call: Context.Context<never>) => Effect.Effect<unknown, unknown, R>;
};

/** An action. `R` is the app's own services that it uses, which the server must provide. */
export type ActionDef<R = unknown> = {
  name: string;
  kind: Kind;
  auth: Auth;
  access: Access;
  sessionOnly: boolean;
  mcp: "hidden" | undefined;
  destructive: boolean;
  http: string;
  description: string;
  label: ActionLabel | undefined;
  input: InputCodec;
  output: Codec;
  errors: readonly ErrorClass[];
  events: readonly string[];
  redact: readonly string[];
  /** Undefined for the default. */
  rateLimit: RateLimit | false | undefined;
  /** Null for a write, which has no limit. */
  maxResultBytes: number | null;
  auditRead: boolean;
  prepare: (raw: unknown) => Effect.Effect<Prepared<R>, InvalidInput>;
};

/** Provides the services of one call, and leaves the app's own for the server to provide. */
const fromRunner =
  <Used>(call: Context.Context<never>) =>
  <T, E>(self: Effect.Effect<T, E, Used>): Effect.Effect<T, E, Exclude<Used, CallServices>> =>
    // The runner puts in what `Provided` says for this action, and `Missing` refused the rest.
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion
    Effect.provideContext(self, call as Context.Context<CallServices>);

const GeneratorFunction: unknown = Object.getPrototypeOf(function* () {});

/** One function that returns an Effect, whichever way the handler was written. */
function wrap<Input, A, E, Y extends Effect.Effect<unknown, E, unknown>, S>(
  name: string,
  handler: (input: Input) => Generator<Y, A, never> | Effect.Effect<A, E, S>,
): (input: Input) => Effect.Effect<A, E, Effect.Services<Y> | S> {
  if (Object.getPrototypeOf(handler) === GeneratorFunction) {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion
    return Effect.fn(name)(handler as (input: Input) => Effect.fn.Return<A, E, Effect.Services<Y>>);
  }
  // Not a generator, so it returned an Effect.
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  const plain = handler as (input: Input) => Effect.Effect<A, E, S>;
  return (input) => plain(input).pipe(Effect.withSpan(name));
}

function authOf(access: Access): Auth {
  if (access === "public") return "public";
  return access.kind === "link" ? "link" : "session";
}

export function defineAction<
  const H extends Route,
  I extends InputCodec,
  O extends Codec,
  const K extends Kind,
  const X extends Access,
  E extends ErrorClass = never,
  Y extends Yieldable<E["Type"]> = never,
  S = never,
>(spec: ActionSpec<H, I, O, K, X, E, Y, S>): ActionDef<Exclude<Effect.Services<Y> | S, CallServices>> {
  type Used = Effect.Services<Y> | S;
  assertDistinct(spec.name, spec.errors ?? []);
  const { name, http, kind, redact = [], sessionOnly = false } = spec;
  if (sessionOnly && authOf(spec.access) !== "session") throw new Error(`${name}: sessionOnly needs someone signed in`);
  checkRoute({ name, http, kind, redact, fields: Object.keys(spec.input.fields) });
  if (spec.rateLimit) checkRateLimit(name, spec.rateLimit);
  const handler = wrap<I["Type"], O["Type"], E["Type"] | Undeclared, Y, S>(spec.name, spec.handler);
  const decode = Schema.decodeUnknownEffect(spec.input);
  const encodeInput = Schema.encodeUnknownEffect(spec.input);
  const encode = Schema.encodeUnknownEffect(spec.output);
  return {
    name: spec.name,
    kind: spec.kind,
    auth: authOf(spec.access),
    access: spec.access,
    sessionOnly,
    mcp: spec.mcp,
    destructive: spec.destructive ?? parseRoute(http).method === "DELETE",
    http,
    description: spec.description,
    label: spec.label,
    input: spec.input,
    output: spec.output,
    errors: spec.errors ?? [],
    events: spec.events ?? [],
    redact,
    rateLimit: spec.rateLimit,
    maxResultBytes: spec.kind === "read" ? (spec.maxResultBytes ?? MAX_RESULT_BYTES) : null,
    auditRead: spec.auditRead ?? false,
    prepare: (raw) =>
      decode(raw).pipe(
        Effect.mapError((error) => new InvalidInput({ message: error.message })),
        // The input as the action sees it, encoded again: fields the schema does not know are gone,
        // so they neither change the idempotency hash nor reach the audit log.
        Effect.flatMap((input) => Effect.map(Effect.orDie(encodeInput(input)), (encoded) => ({ input, encoded }))),
        Effect.map(({ input, encoded }) => ({
          input: toJson(encoded),
          run: (call) =>
            handler(input).pipe(
              // Encoding also drops fields that the contract does not mention.
              Effect.flatMap((output) => Effect.orDie(encode(output))),
              Effect.map(toJson),
              fromRunner<Used>(call),
            ),
        })),
      ),
  };
}

/** The app's own services an action uses. */
export type ServicesOf<A> = A extends ActionDef<infer R> ? R : never;

export type ActionRegistry<R = unknown> = Record<string, ActionDef<R>>;

/** Leaves out `prepare`, or TypeScript would guess the services of an action written inside the list. */
type Listed = Omit<ActionDef, "prepare">;

export function actionRegistry<const L extends readonly Listed[]>(list: L): ActionRegistry<ServicesOf<L[number]>> {
  const registry = Object.fromEntries(list.map((action) => [action.name, action]));
  if (Object.keys(registry).length !== list.length) throw new Error("two actions share a name");
  checkRoutes(list);
  // `L` knows which services the list needs. `Object.fromEntries` forgets them.
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  return registry as ActionRegistry<ServicesOf<L[number]>>;
}

/** Own-property lookup, so names such as "constructor" are unknown rather than inherited. */
export function findAction<R>(actions: ActionRegistry<R>, name: string): ActionDef<R> | undefined {
  return Object.hasOwn(actions, name) ? actions[name] : undefined;
}

export type RunRequest = {
  /**
   * Who is acting, for permissions and the idempotency key space: a user id, or for callers the
   * server itself created, a name such as `workflow:invoice-payout`. In a session action this is
   * the id of `CurrentActor`.
   */
  actorId: string | null;
  // defect:multi-tenant
  /** The organisation the call acts in. Session actions need one. Checked by the surface, not the runner. */
  orgId: string | null;
  // defect:end multi-tenant
  /** How the person proved who they are: by signing in to the app, or with a token given to another program. */
  credential?: "session" | "token";
  /** The secret from a link. Only for actions run by one. */
  linkSecret?: string | null;
  requestId: string;
  idempotencyKey: string | null;
  /**
   * Permissions for callers the server itself created, such as workflows and webhooks.
   * When present they replace the permission table. Never fill this from client input.
   */
  grants?: readonly string[];
  /** How the call arrived. */
  via: Via;
  /** Which webhook delivery, workflow run or schedule. */
  viaRef?: string | null;
  /**
   * The accountable user, logged as `action_log.actor_id`. Defaults to `actorId` for calls over
   * HTTP and MCP, and to nobody otherwise. A workflow step passes the user who started the run.
   */
  onBehalfOf?: string | null;
  /** What sent the call, such as `web /invoices` or `claude-code`. For debugging only. */
  client?: string | null;
  ip?: string | null;
  traceId?: string | null;
};
