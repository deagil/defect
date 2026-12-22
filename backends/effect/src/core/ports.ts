import { Data, type Duration, Effect } from "effect";
import { reportError } from "./errors.js";
import { currentTraceId } from "./trace.js";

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
 * A promise inside an integration's `run`, such as a fetch. If it rejects, that is a fault. Pass
 * the signal on, so the call stops at its deadline.
 */
export function attempt<T>(run: (signal: AbortSignal) => Promise<T>): Effect.Effect<T, AttemptFailed> {
  return Effect.tryPromise({ try: run, catch: (cause) => new AttemptFailed({ cause }) });
}

export type PortCall<T, F> = {
  name: string;
  deadline: Duration.Input;
  /** Must identify the business operation, so that every retry sends the same key. */
  idempotencyKey: string;
  run: Effect.Effect<T, F | AttemptFailed>;
};

const isAttemptFailed = (error: unknown): error is AttemptFailed => error instanceof AttemptFailed;

/**
 * Runs an outbound call. A call that times out may still have succeeded remotely,
 * which is why the key is required. Faults are reported to the error log. The failures
 * the vendor call declares are answers, so they are only returned.
 */
export function callPort<T, F>(call: PortCall<T, F>): Effect.Effect<T, F | PortFault> {
  if (!call.idempotencyKey) return Effect.die(new Error(`${call.name} requires an idempotency key`));
  const fault = (error: PortFault, cause: unknown) =>
    Effect.gen(function* () {
      const traceId = yield* currentTraceId;
      yield* Effect.promise(() => reportError({ source: "integration", sourceRef: call.name, traceId, error: cause }));
      return yield* error;
    });
  return call.run.pipe(
    Effect.catchIf(isAttemptFailed, ({ cause }) => fault(new PortFailure({ port: call.name, cause }), cause)),
    Effect.timeoutOrElse({
      duration: call.deadline,
      orElse: () => {
        const late = new DeadlineExceeded({ port: call.name });
        return fault(late, late);
      },
    }),
    Effect.withSpan(`integration ${call.name}`, { attributes: { "dstack.integration": call.name } }),
  );
}

/** One method of an integration: its deadline, how its key comes from the input, and the vendor call. */
export type IntegrationMethod<I, O, F> = {
  /** The call fails with DeadlineExceeded after this, even if the vendor ignores the signal. */
  deadline: Duration.Input;
  /** Identifies the business operation, so every retry of the same input sends the same key. */
  key: (input: I) => string;
  /**
   * The vendor call. Make each request with `attempt`, and send `idempotencyKey` with it. Fail with
   * a tagged error for an answer the caller should act on, such as a declined card. Every caller then
   * has to deal with it, or it does not compile.
   */
  run: (input: I, call: { idempotencyKey: string }) => Effect.Effect<O, F | AttemptFailed>;
};

/** Declares one integration method. The input type comes from `key`, and `run` gets it too. */
export function method<I, O, F = never>(spec: IntegrationMethod<I, O, F>): IntegrationMethod<I, O, F> {
  return spec;
}

type Client<T> = {
  [K in keyof T]: T[K] extends IntegrationMethod<infer I, infer O, infer F>
    ? (input: I) => Effect.Effect<O, Exclude<F, AttemptFailed> | PortFault>
    : never;
};

/**
 * The only way to call a vendor. Every method has a deadline and a key derived from its input,
 * and runs through callPort as `<name>.<method>`.
 *
 *   export const payments = defineIntegration("payments", {
 *     charge: method({ deadline: "5 seconds", key: (invoice: Invoice) => `invoice:${invoice.id}:charge`, run: … }),
 *   });
 */
export function defineIntegration<T extends Record<string, IntegrationMethod<never, unknown, unknown>>>(
  name: string,
  methods: T,
): Client<T> {
  const client: Record<string, (input: unknown) => Effect.Effect<unknown, unknown>> = {};
  for (const [methodName, spec] of Object.entries(methods)) {
    // `method` already checked each input type; here every method is called the same way.
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion
    const call = spec as unknown as IntegrationMethod<unknown, unknown, unknown>;
    client[methodName] = (input) => {
      const idempotencyKey = call.key(input);
      return callPort({
        name: `${name}.${methodName}`,
        deadline: call.deadline,
        idempotencyKey,
        run: call.run(input, { idempotencyKey }),
      });
    };
  }
  // Each entry was built from the method of the same name, so it has that method's types.
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  return client as Client<T>;
}
