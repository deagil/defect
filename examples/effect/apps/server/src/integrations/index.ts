import { Layer } from "effect";
import { FetchHttpClient } from "effect/http";
// dstack:feature email
import { Email } from "./email.js";
// dstack:end email
import { Payments } from "./payments.js";
// dstack:feature storage
import { Storage } from "./storage.js";
// dstack:end storage

/**
 * Every integration of the app, merged into one layer. The server does not compile while one that a
 * workflow uses is missing here, and does not start while one has a missing or wrong setting.
 */
export const IntegrationsLive = Layer.mergeAll(
  Payments.layer,
  // dstack:feature email
  Email.layer,
  // dstack:end email
  // dstack:feature storage
  Storage.layer,
  // dstack:end storage
).pipe(Layer.provide(FetchHttpClient.layer));
