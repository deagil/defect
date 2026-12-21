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

  const controller = new AbortController();
  const deadline = Promise.withResolvers<never>();
  const timer = setTimeout(() => {
    deadline.reject(new DeadlineExceeded(`${call.name} exceeded deadline of ${call.deadlineMs}ms`));
    controller.abort();
  }, call.deadlineMs);
  try {
    return await Promise.race([call.run(controller.signal), deadline.promise]);
  } finally {
    clearTimeout(timer);
  }
}
