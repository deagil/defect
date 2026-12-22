import { Layer } from "effect";
import { FetchHttpClient } from "effect/http";
// dstack:feature email
import { Email } from "./email.js";
// dstack:end email

/**
 * Every integration of the app, merged into one layer. Add yours to the list, such as `Payments.layer`.
 * The server does not compile while one that a workflow uses is missing here, and does not start while
 * one has a missing or wrong setting.
 */
export const IntegrationsLive = Layer.mergeAll(
  // dstack:feature email
  Email.layer,
  // dstack:end email
  Layer.empty,
).pipe(Layer.provide(FetchHttpClient.layer));
