import { DateTime, Effect } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";
import { defineIntegration, method } from "../core/ports.js";
import { objectUrl, signedLink, storageConfig } from "../core/storage.js";

/**
 * The storage service, for calls the server makes itself. Files do not pass through here: people send and
 * fetch them with the links from services/files.ts.
 */
export const Storage = defineIntegration("storage", storageConfig, {
  /** Deletes a file. One that is not there counts as deleted. */
  remove: method({
    deadline: "15 seconds",
    key: ({ key }: { key: string }) => `file:${key}:remove`,
    run: Effect.fnUntraced(function* ({ key }, { settings }) {
      const at = DateTime.toDateUtc(yield* DateTime.now);
      const url = objectUrl(settings.url, key);
      const response = yield* HttpClient.del(signedLink({ method: "DELETE", url, at, seconds: 60 }, settings));
      if (response.status !== 404) yield* HttpClientResponse.filterStatusOk(response);
    }),
  }),
});
