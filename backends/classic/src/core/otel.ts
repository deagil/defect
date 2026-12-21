import {
  type Context,
  context,
  type Span,
  SpanKind,
  SpanStatusCode,
  type Tracer as OtelTracer,
  trace,
} from "@opentelemetry/api";
import { AsyncLocalStorageContextManager } from "@opentelemetry/context-async-hooks";
import { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-http";
import { resourceFromAttributes } from "@opentelemetry/resources";
import { BatchSpanProcessor, SimpleSpanProcessor, type SpanExporter, TracerProvider } from "@opentelemetry/sdk-trace";
import pg from "pg";
import { APP_NAME, APPLICATION_VERSION } from "../app-info.js";
import { type Attributes, setTracer } from "./trace.js";

function fail(span: Span, error: unknown): void {
  span.recordException(error instanceof Error ? error : String(error));
  span.setStatus({ code: SpanStatusCode.ERROR });
}

function clean(attributes: Attributes): Record<string, string | number | boolean> {
  const defined: Record<string, string | number | boolean> = {};
  for (const [key, value] of Object.entries(attributes)) if (value !== undefined) defined[key] = value;
  return defined;
}

/** The SQL text of a pg query call, whether it was passed as a string or a config object. */
function queryText(config: unknown): string {
  if (typeof config === "string") return config;
  if (typeof config === "object" && config !== null && "text" in config && typeof config.text === "string") {
    return config.text;
  }
  return "";
}

type Query = (this: pg.Client, ...args: unknown[]) => unknown;

/**
 * Gives every Postgres query a child span with its SQL text. Values are never recorded, so
 * redacted and personal data stay out of traces. Returns a function that undoes it.
 */
function tracePostgres(tracer: OtelTracer): () => void {
  const prototype: { query: Query } = pg.Client.prototype;
  const original = prototype.query;
  prototype.query = function query(this: pg.Client, ...args: unknown[]): unknown {
    const span = tracer.startSpan("db.query", {
      kind: SpanKind.CLIENT,
      attributes: { "db.system.name": "postgresql", "db.query.text": queryText(args[0]).slice(0, 2000) },
    });
    const callback = args.at(-1);
    if (typeof callback === "function") {
      args[args.length - 1] = (error: unknown, ...rest: unknown[]) => {
        if (error) fail(span, error);
        span.end();
        return Reflect.apply(callback, undefined, [error, ...rest]);
      };
    }
    const active: Context = trace.setSpan(context.active(), span);
    const result = context.with(active, () => Reflect.apply(original, this, args));
    if (result instanceof Promise) {
      return result.then(
        (value: unknown) => {
          span.end();
          return value;
        },
        (error: unknown) => {
          fail(span, error);
          span.end();
          throw error;
        },
      );
    }
    if (typeof callback !== "function") span.end();
    return result;
  };
  return () => {
    prototype.query = original;
  };
}

/**
 * Starts tracing: a span per action run, per Postgres query and per integration call, exported
 * over OTLP to `OTEL_EXPORTER_OTLP_ENDPOINT`. Tests pass their own exporter.
 */
export function startTracing(options: { exporter?: SpanExporter } = {}): { stop: () => Promise<void> } {
  const contextManager = new AsyncLocalStorageContextManager().enable();
  context.setGlobalContextManager(contextManager);
  const provider = new TracerProvider({
    resource: resourceFromAttributes({ "service.name": APP_NAME, "service.version": APPLICATION_VERSION }),
    spanProcessors: [
      options.exporter
        ? new SimpleSpanProcessor({ exporter: options.exporter })
        : new BatchSpanProcessor({ exporter: new OTLPTraceExporter() }),
    ],
  });
  trace.setGlobalTracerProvider(provider);
  const tracer = provider.getTracer("dstack");

  setTracer({
    span: (name, attributes, work) =>
      tracer.startActiveSpan(name, { attributes: clean(attributes) }, async (span) => {
        try {
          return await work((more) => span.setAttributes(clean(more)));
        } catch (error) {
          fail(span, error);
          throw error;
        } finally {
          span.end();
        }
      }),
    traceId: () => trace.getActiveSpan()?.spanContext().traceId ?? null,
  });
  const untrace = tracePostgres(tracer);

  return {
    stop: async () => {
      setTracer(undefined);
      untrace();
      await provider.shutdown();
      trace.disable();
      context.disable();
    },
  };
}
