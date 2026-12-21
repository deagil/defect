import { reportError } from "./errors.js";
import { currentTraceId, span } from "./trace.js";

export type PortCall<T> = {
  name: string;
  deadlineMs: number;
  /** Must identify the business operation, so that every retry sends the same key. */
  idempotencyKey: string;
  run: (signal: AbortSignal) => Promise<T>;
};

export class DeadlineExceeded extends Error {
  override readonly name = "DeadlineExceeded";
}

/**
 * Runs an outbound call. The deadline holds even if the adapter ignores the signal.
 * A call that times out may still have succeeded remotely, which is why the key is required.
 */
export async function callPort<T>(call: PortCall<T>): Promise<T> {
  if (!call.idempotencyKey) {
    throw new Error(`${call.name} requires an idempotency key`);
  }
  if (!Number.isFinite(call.deadlineMs) || call.deadlineMs <= 0) {
    throw new Error(`${call.name} requires a positive deadline`);
  }

  return span(`integration ${call.name}`, { "dstack.integration": call.name }, async () => {
    const controller = new AbortController();
    const deadline = Promise.withResolvers<never>();
    const timer = setTimeout(() => {
      deadline.reject(new DeadlineExceeded(`${call.name} exceeded deadline of ${call.deadlineMs}ms`));
      controller.abort();
    }, call.deadlineMs);
    try {
      return await Promise.race([call.run(controller.signal), deadline.promise]);
    } catch (error) {
      await reportError({ source: "integration", sourceRef: call.name, traceId: currentTraceId(), error });
      throw error;
    } finally {
      clearTimeout(timer);
    }
  });
}

/** One method of an integration: its deadline, how its key comes from the input, and the vendor call. */
export type IntegrationMethod<I, O> = {
  /** Milliseconds. The call fails with DeadlineExceeded after this, even if the vendor ignores the signal. */
  deadline: number;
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
  [K in keyof T]: T[K] extends IntegrationMethod<infer I, infer O> ? (input: I) => Promise<O> : never;
};

/**
 * The only way to call a vendor. Every method has a deadline and a key derived from its input,
 * and runs through callPort as `<name>.<method>`.
 *
 *   export const payments = defineIntegration("payments", {
 *     charge: method({ deadline: 5000, key: (invoice: Invoice) => `invoice:${invoice.id}:charge`, run: … }),
 *   });
 */
export function defineIntegration<T extends Record<string, IntegrationMethod<never, unknown>>>(
  name: string,
  methods: T,
): Client<T> {
  const client: Record<string, (input: unknown) => Promise<unknown>> = {};
  for (const [methodName, spec] of Object.entries(methods)) {
    // `method` already checked each input type; here every method is called the same way.
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion
    const call = spec as unknown as IntegrationMethod<unknown, unknown>;
    client[methodName] = (input) => {
      const idempotencyKey = call.key(input);
      return callPort({
        name: `${name}.${methodName}`,
        deadlineMs: call.deadline,
        idempotencyKey,
        run: (signal) => call.run(input, { signal, idempotencyKey }),
      });
    };
  }
  // Each entry was built from the method of the same name, so it has that method's types.
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  return client as Client<T>;
}
