import { Layer } from "effect";

/**
 * Every integration of the app, merged into one layer:
 * `Layer.mergeAll(Payments.layer, …).pipe(Layer.provide(FetchHttpClient.layer))`, with
 * `FetchHttpClient` from `effect/http`. The server does not compile while one that a workflow uses is
 * missing here, and does not start while one has a missing or wrong setting.
 */
export const IntegrationsLive = Layer.empty;
