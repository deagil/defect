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
  );
}
