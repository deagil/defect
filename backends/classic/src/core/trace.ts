/**
 * Where tracing plugs in. Without the otel feature this does nothing: no span is made and no
 * OpenTelemetry package is loaded. `core/otel.ts` replaces it when an endpoint is configured.
 */
export type Attributes = Record<string, string | number | boolean | undefined>;

export type Tracer = {
  /** Runs `work` in a span. `annotate` adds attributes once the outcome is known. */
  span: <T>(
    name: string,
    attributes: Attributes,
    work: (annotate: (more: Attributes) => void) => Promise<T>,
  ) => Promise<T>;
  /** The current trace id, for the action log. */
  traceId: () => string | null;
};

const none: Tracer = { span: (_name, _attributes, work) => work(() => undefined), traceId: () => null };
let current = none;

/**
 * Installs a tracer, or removes it with `undefined`.
 * @public The otel feature calls this, and an app may install its own.
 */
export function setTracer(tracer: Tracer | undefined): void {
  current = tracer ?? none;
}

export const span: Tracer["span"] = (name, attributes, work) => current.span(name, attributes, work);
export const currentTraceId = (): string | null => current.traceId();
