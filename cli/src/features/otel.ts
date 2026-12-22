import { type Feature, server } from "./feature.js";

export const otel: Feature = {
  name: "otel",
  title: "OpenTelemetry traces",
  summary: "OpenTelemetry traces over OTLP when OTEL_EXPORTER_OTLP_ENDPOINT is set: actions, SQL, integrations",
  onByDefault: false,
  files: () => [server("src/core/otel.ts"), server("tests/integration/tracing.test.ts")],
  regions: () => [server("src/server.ts")],
  serverPackages: () => ({
    dependencies: [
      "@effect/opentelemetry",
      "@opentelemetry/api",
      "@opentelemetry/exporter-trace-otlp-http",
      "@opentelemetry/resources",
      "@opentelemetry/sdk-trace",
      "@opentelemetry/semantic-conventions",
    ],
  }),
};
