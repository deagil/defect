import { Layer } from "effect";
import { FetchHttpClient } from "effect/http";
// defect:feature assistant
import { AssistantModelLive } from "./assistant-model.js";
// defect:end assistant
// defect:feature email
import { Email } from "./email.js";
// defect:end email
// defect:feature storage
import { Storage } from "./storage.js";
// defect:end storage

/**
 * Every integration of the app, merged into one layer. Add yours to the list, such as `Payments.layer`.
 * The server does not compile while one that a workflow uses is missing here, and does not start while
 * one has a missing or wrong setting.
 */
export const IntegrationsLive = Layer.mergeAll(
  // defect:feature assistant
  AssistantModelLive,
  // defect:end assistant
  // defect:feature email
  Email.layer,
  // defect:end email
  // defect:feature storage
  Storage.layer,
  // defect:end storage
  Layer.empty,
).pipe(Layer.provide(FetchHttpClient.layer));
