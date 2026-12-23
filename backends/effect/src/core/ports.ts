import { Config, Context, Data, type Duration, Effect, Layer, Schema } from "effect";
import { type HttpBody, HttpClient, HttpClientError } from "effect/http";
import { reportError } from "./errors.js";
import { currentTraceId, TracingEnabled } from "./trace.js";

/** The vendor call went wrong in a way it did not declare, such as an outage. Trying again may help. */
export class PortFailure extends Data.TaggedError("PortFailure")<{ port: string; cause: unknown }> {
  override get message(): string {
    return `${this.port} failed: ${this.cause instanceof Error ? this.cause.message : String(this.cause)}`;
  }
}
/** No answer in time. The vendor may still have done the work. */
export class DeadlineExceeded extends Data.TaggedError("DeadlineExceeded")<{ port: string }> {
  override get message(): string {
    return `${this.port} did not answer in time`;
  }
}

/** What went wrong with the call itself, as opposed to the vendor's answer. Workflow steps retry these. */
export type PortFault = PortFailure | DeadlineExceeded;

/** Raised by `attempt`. callPort turns it into a PortFailure that names the integration. */
class AttemptFailed extends Data.TaggedError("AttemptFailed")<{ cause: unknown }> {}

/**
 * A promise inside an integration's `run`, such as a call to a vendor's SDK. If it rejects, that is a
 * fault. Pass the signal on, so the call stops at its deadline. Plain requests need no `attempt`: make
 * them with Effect's `HttpClient`.
 */
export function attempt<T>(run: (signal: AbortSignal) => Promise<T>): Effect.Effect<T, AttemptFailed> {
  return Effect.tryPromise({ try: run, catch: (cause) => new AttemptFailed({ cause }) });
}

/** Ways a vendor call goes wrong that are not the vendor's answer: no reply, a bad status, or one that does not fit its schema. */
type VendorFault = AttemptFailed | HttpClientError.HttpClientError | HttpBody.HttpBodyError | Schema.SchemaError;

const VENDOR_FAULTS = new Set<unknown>([
  "AttemptFailed",
  "HttpClientError",
  "HttpBodyError",
  "SchemaError",
] satisfies VendorFault["_tag"][]);

function isVendorFault(error: unknown): error is VendorFault {
  return typeof error === "object" && error !== null && "_tag" in error && VENDOR_FAULTS.has(error._tag);
}

export type PortCall<T, F, R = never> = {
  name: string;
  deadline: Duration.Input;
  /** Must identify the business operation, so that every retry sends the same key. */
  idempotencyKey: string;
  run: Effect.Effect<T, F | VendorFault, R>;
};

/**
 * Runs an outbound call. A call that times out may still have succeeded remotely,
 * which is why the key is required. Faults are reported to the error log. The failures
 * the vendor call declares are answers, so they are only returned.
 */
export function callPort<T, F, R = never>(
  call: PortCall<T, F, R>,
): Effect.Effect<T, Exclude<F, VendorFault> | PortFault, R> {
  if (!call.idempotencyKey) return Effect.die(new Error(`${call.name} requires an idempotency key`));
  const fault = (error: PortFault, cause: unknown) =>
    Effect.gen(function* () {
      const traceId = yield* currentTraceId;
      const status = HttpClientError.isHttpClientError(cause) ? cause.response?.status : undefined;
      const context = status === undefined ? {} : { context: { status } };
      yield* Effect.promise(() =>
        reportError({ source: "integration", sourceRef: call.name, traceId, error: cause, ...context }),
      );
      return yield* error;
    });
  return Effect.gen(function* () {
    // Without the otel feature the trace goes nowhere, so its id would mean nothing to the vendor.
    const propagate = yield* TracingEnabled;
    return yield* call.run.pipe(Effect.provideService(HttpClient.TracerPropagationEnabled, propagate));
  }).pipe(
    Effect.catchIf(isVendorFault, (error) => {
      const cause = error._tag === "AttemptFailed" ? error.cause : error;
      return fault(new PortFailure({ port: call.name, cause }), cause);
    }),
    Effect.timeoutOrElse({
      duration: call.deadline,
      orElse: () => {
        const late = new DeadlineExceeded({ port: call.name });
        return fault(late, late);
      },
    }),
    Effect.withSpan(`integration ${call.name}`, { attributes: { "defect.integration": call.name } }),
  );
}

/** One method of an integration: its deadline, how its key comes from the input, and the vendor call. */
export type IntegrationMethod<I, O, F, S> = {
  /** The call fails with DeadlineExceeded after this, even if the vendor ignores the signal. */
  deadline: Duration.Input;
  /** Identifies the business operation, so every retry of the same input sends the same key. */
  key: (input: I) => string;
  /**
   * The vendor call. Make requests with `HttpClient`, or an SDK's with `attempt`, and send
   * `idempotencyKey` with each. Fail with a tagged error for an answer the caller should act on, such
   * as a declined card. Every caller then has to deal with it, or it does not compile.
   */
  run: (
    input: I,
    call: { idempotencyKey: string; settings: S },
  ) => Effect.Effect<O, F | VendorFault, HttpClient.HttpClient>;
};

/** Declares one integration method. The input type comes from `key`, and `run` gets it too. */
export function method<I, O, F = never, S = unknown>(
  spec: IntegrationMethod<I, O, F, S>,
): IntegrationMethod<I, O, F, S> {
  return spec;
}

/**
 * Marks an effect that calls the integration of this name. It only runs where the integration's
 * layer, or a fake one, is provided.
 */
export interface Integration<out Name extends string> {
  readonly "~defect/Integration": Name;
}

type Methods<S> = Record<string, IntegrationMethod<never, unknown, unknown, S>>;

type Calls<Name extends string, T> = {
  [K in keyof T]: T[K] extends IntegrationMethod<infer I, infer O, infer F, never>
    ? (input: I) => Effect.Effect<O, Exclude<F, VendorFault> | PortFault, Integration<Name>>
    : never;
};

type Fakes<T> = {
  [K in keyof T]?: T[K] extends IntegrationMethod<infer I, infer O, infer F, never>
    ? (input: I, call: { idempotencyKey: string }) => Effect.Effect<O, F | VendorFault>
    : never;
};

type Layers<Name extends string, T> = {
  /** The real vendor. Reads the settings when the server starts, which a missing or wrong one stops. */
  layer: Layer.Layer<Integration<Name>, never, HttpClient.HttpClient>;
  /**
   * Stands in for the vendor in a test. Each function replaces a method's `run`, so calls keep their
   * deadline and get the same idempotency key. Calling a method that is left out ends the run.
   */
  fake: (methods: Fakes<T>) => Layer.Layer<Integration<Name>>;
};

export type IntegrationService<Name extends string, T> = Calls<Name, T> & Layers<Name, T>;

/** Any method, once its types no longer matter. */
type AnyMethod = IntegrationMethod<unknown, unknown, unknown, unknown>;
type Run = (input: unknown, call: { idempotencyKey: string }) => Effect.Effect<unknown, unknown>;

/**
 * The only way to call a vendor. Every method has a deadline and a key derived from its input,
 * and runs through callPort as `<name>.<method>`.
 *
 *   const settings = Config.all({ url: Config.URL("PAYMENTS_URL") });
 *
 *   export const Payments = defineIntegration("payments", settings, {
 *     charge: method({ deadline: "5 seconds", key: (invoice: Invoice) => `invoice:${invoice.id}:charge`, run: … }),
 *   });
 *
 * Leave `settings` out if there are none. Call it as `Payments.charge(invoice)`, add `Payments.layer`
 * to `IntegrationsLive`, and provide `Payments.fake({ charge: … })` instead in a test.
 */
export function defineIntegration<
  const Name extends string,
  T extends Methods<unknown> & { layer?: never; fake?: never },
>(name: Name, methods: T): IntegrationService<Name, T>;
export function defineIntegration<const Name extends string, S, T extends Methods<S> & { layer?: never; fake?: never }>(
  name: Name,
  settings: Config.Config<S>,
  methods: T,
): IntegrationService<Name, T>;
export function defineIntegration(
  name: string,
  ...rest: [methods: object] | [settings: Config.Config<unknown>, methods: object]
): unknown {
  const [settings, methods] = rest.length === 2 ? rest : [Config.succeed(undefined), rest[0]];
  // The signatures above checked each method; here every one is called the same way.
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  const specs = Object.entries(methods) as [string, AnyMethod][];
  const Runs = Context.Service<Integration<string>, Record<string, Run | undefined>>(`defect/integration/${name}`);

  const calls = specs.map(([methodName, { deadline, key }]) => {
    const port = `${name}.${methodName}`;
    const call = (input: unknown) =>
      Effect.gen(function* () {
        const run = (yield* Runs)[methodName];
        if (!run) return yield* Effect.die(new Error(`${port} was called, but the test's fake has no ${methodName}`));
        const idempotencyKey = key(input);
        return yield* callPort({ name: port, deadline, idempotencyKey, run: run(input, { idempotencyKey }) });
      });
    return [methodName, call];
  });

  const layer = Layer.effect(
    Runs,
    Effect.gen(function* () {
      const client = yield* HttpClient.HttpClient;
      const found = yield* settings.pipe(
        Effect.catch((error) => Effect.die(new Error(`Wrong settings for ${name}: ${error.cause.message}`))),
      );
      const live = specs.map(([methodName, { run }]): [string, Run] => [
        methodName,
        (input, { idempotencyKey }) =>
          run(input, { idempotencyKey, settings: found }).pipe(Effect.provideService(HttpClient.HttpClient, client)),
      ]);
      return Object.fromEntries(live);
    }),
  );
  const fake = (runs: Record<string, Run>) => Layer.succeed(Runs, runs);
  return { ...Object.fromEntries(calls), layer, fake };
}
