import { Layer } from "effect";
import { FetchHttpClient } from "effect/http";
// defect:feature email
import { Email } from "./email.js";
// defect:end email
import { Payments } from "./payments.js";
// defect:feature storage
import { Storage } from "./storage.js";
// defect:end storage

/**
 * Every integration of the app, merged into one layer. The server does not compile while one that a
 * workflow uses is missing here, and does not start while one has a missing or wrong setting.
 */
export const IntegrationsLive = Layer.mergeAll(
  Payments.layer,
  // defect:feature email
  Email.layer,
  // defect:end email
  // defect:feature storage
  Storage.layer,
  // defect:end storage
).pipe(Layer.provide(FetchHttpClient.layer));
