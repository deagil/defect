import { Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { Payments } from "./payments.js";

/**
 * Every integration of the app, merged into one layer. With more than one, use
 * `Layer.mergeAll(Payments.layer, …)`. The server does not compile while one that a workflow uses is
 * missing here, and does not start while one has a missing or wrong setting.
 */
export const IntegrationsLive = Payments.layer.pipe(Layer.provide(FetchHttpClient.layer));
