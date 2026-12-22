# Integrations

One file per vendor, made with `defineIntegration`, and added to `IntegrationsLive` in `index.ts`. It is the only
place that may call the vendor, with Effect's `HttpClient` or the vendor's SDK. Workflow steps call integrations.
Actions do not, because a write action holds a database transaction open and cannot undo a remote call.

In a test, provide `Payments.fake({ charge: … })` in place of `Payments.layer`. No HTTP server is needed.
