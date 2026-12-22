import { Cause, Context, Effect, Logger, References } from "effect";
import { log, type Level } from "./log.js";

/**
 * Whether spans go anywhere. Effect always makes spans for `Effect.fn` and `withSpan`, but without
 * the otel feature they are not exported, so their trace ids are not worth logging.
 */
export const TracingEnabled = Context.Reference<boolean>("dstack/TracingEnabled", { defaultValue: () => false });

/** The current trace id while tracing is on, for the action log. */
export const currentTraceId = Effect.gen(function* () {
  if (!(yield* TracingEnabled)) return null;
  const span = yield* Effect.option(Effect.currentSpan);
  return span._tag === "Some" ? span.value.traceId : null;
});

const levels: Partial<Record<string, Level>> = { Fatal: "error", Error: "error", Warn: "warn" };

/** Effect's own logs, written as the same JSON lines as `log()`. Debug and trace are dropped.
 * `Effect.annotateLogs` adds fields, as the runner does with the action and the request id. */
const jsonLogger = Logger.make(({ logLevel, message, cause, fiber }) => {
  if (logLevel === "Debug" || logLevel === "Trace") return;
  const parts = Array.isArray(message) ? message : [message];
  const text = parts.map((part) => (typeof part === "string" ? part : JSON.stringify(part))).join(" ");
  log(levels[logLevel] ?? "info", text, {
    ...fiber.getRef(References.CurrentLogAnnotations),
    ...(cause.reasons.length > 0 ? { cause: Cause.pretty(cause) } : {}),
  });
});

export const JsonLogs = Logger.layer([jsonLogger]);
