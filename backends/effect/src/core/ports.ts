import { reportError } from "./errors.js";
import { currentTraceId } from "./trace.js";
import { Data, type Duration, Effect } from "effect";

export class PortFailure extends Data.TaggedError("PortFailure")<{ port: string; cause: unknown }> {}
export class DeadlineExceeded extends Data.TaggedError("DeadlineExceeded")<{ port: string }> {}

export type PortCall<T> = {
  name: string;
  deadline: Duration.Input;
  /** Must identify the business operation, so that every retry sends the same key. */
  idempotencyKey: string;
  run: (signal: AbortSignal) => Promise<T>;
};

/**
 * Runs an outbound call. A call that times out may still have succeeded remotely,
 * which is why the key is required. Retry with Effect.retry around this.
 */
export function callPort<T>(call: PortCall<T>): Effect.Effect<T, PortFailure | DeadlineExceeded> {
  if (!call.idempotencyKey) return Effect.die(new Error(`${call.name} requires an idempotency key`));
  return Effect.tryPromise({
    try: (signal) => call.run(signal),
    catch: (cause) => new PortFailure({ port: call.name, cause }),
  }).pipe(
    Effect.timeoutOrElse({
      duration: call.deadline,
      orElse: () => Effect.fail(new DeadlineExceeded({ port: call.name })),
    }),
    Effect.tapError((error) =>
      currentTraceId.pipe(
        Effect.flatMap((traceId) =>
          Effect.promise(() =>
            reportError({
              source: "integration",
              sourceRef: call.name,
              traceId,
              error: error._tag === "PortFailure" ? error.cause : error,
            }),
          ),
        ),
      ),
    ),
    Effect.withSpan(`integration ${call.name}`, { attributes: { "dstack.integration": call.name } }),
  );
}

/** One method of an integration: its deadline, how its key comes from the input, and the vendor call. */
export type IntegrationMethod<I, O> = {
  /** The call fails with DeadlineExceeded after this, even if the vendor ignores the signal. */
  deadline: Duration.Input;
  /** Identifies the business operation, so every retry of the same input sends the same key. */
  key: (input: I) => string;
  /** The vendor call. Send `idempotencyKey` to the vendor and pass `signal` to fetch. */
  run: (input: I, call: { signal: AbortSignal; idempotencyKey: string }) => Promise<O>;
};

/** Declares one integration method. The input type comes from `key`, and `run` gets it too. */
export function method<I, O>(spec: IntegrationMethod<I, O>): IntegrationMethod<I, O> {
  return spec;
}

type Client<T> = {
  [K in keyof T]: T[K] extends IntegrationMethod<infer I, infer O>
    ? (input: I) => Effect.Effect<O, PortFailure | DeadlineExceeded>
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
export function defineIntegration<T extends Record<string, IntegrationMethod<never, unknown>>>(
  name: string,
  methods: T,
): Client<T> {
  const client: Record<string, (input: unknown) => Effect.Effect<unknown, PortFailure | DeadlineExceeded>> = {};
  for (const [methodName, spec] of Object.entries(methods)) {
    // `method` already checked each input type; here every method is called the same way.
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion
    const call = spec as unknown as IntegrationMethod<unknown, unknown>;
    client[methodName] = (input) => {
      const idempotencyKey = call.key(input);
      return callPort({
        name: `${name}.${methodName}`,
        deadline: call.deadline,
        idempotencyKey,
        run: (signal) => call.run(input, { signal, idempotencyKey }),
      });
    };
  }
  // Each entry was built from the method of the same name, so it has that method's types.
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  return client as Client<T>;
}
