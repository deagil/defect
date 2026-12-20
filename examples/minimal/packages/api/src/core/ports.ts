export type PortCall<T> = {
  name: string;
  deadlineMs: number;
  idempotencyKey: string;
  run: (signal: AbortSignal) => Promise<T>;
};

export async function callPort<T>(call: PortCall<T>): Promise<T> {
  if (!call.idempotencyKey) {
    throw new Error(`${call.name} requires an idempotency key`);
  }
  if (!Number.isFinite(call.deadlineMs) || call.deadlineMs <= 0) {
    throw new Error(`${call.name} requires a positive deadline`);
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), call.deadlineMs);
  try {
    return await call.run(controller.signal);
  } catch (error) {
    if (controller.signal.aborted) {
      throw new Error(`${call.name} exceeded deadline of ${call.deadlineMs}ms`, { cause: error });
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}
