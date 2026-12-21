import * as OtelTracer from "@effect/opentelemetry/OtelTracer";
import { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-http";
import { resourceFromAttributes } from "@opentelemetry/resources";
import { BatchSpanProcessor, SimpleSpanProcessor, type SpanExporter, TracerProvider } from "@opentelemetry/sdk-trace";
import { Effect, Layer } from "effect";
import { APP_NAME, APPLICATION_VERSION } from "../app-info.js";
import { TracingEnabled } from "./trace.js";

/**
 * Exports Effect's spans: one per action run, per SQL statement and per integration call, plus the
 * workflow engine's. They go over OTLP to `OTEL_EXPORTER_OTLP_ENDPOINT`. Tests pass their own exporter.
 */
export function tracingLayer(options: { exporter?: SpanExporter } = {}) {
  const provider = Layer.effect(
    OtelTracer.OtelTracerProvider,
    Effect.acquireRelease(
      Effect.sync(
        () =>
          new TracerProvider({
            resource: resourceFromAttributes({ "service.name": APP_NAME, "service.version": APPLICATION_VERSION }),
            spanProcessors: [
              options.exporter
                ? new SimpleSpanProcessor({ exporter: options.exporter })
                : new BatchSpanProcessor({ exporter: new OTLPTraceExporter() }),
            ],
          }),
      ),
      (opened) => Effect.promise(() => opened.shutdown()),
    ),
  );
  return Layer.mergeAll(OtelTracer.layer.pipe(Layer.provide(provider)), Layer.succeed(TracingEnabled, true));
}
