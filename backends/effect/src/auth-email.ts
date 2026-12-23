import { Context, Effect, Layer } from "effect";
import type { WorkflowEngine } from "effect/workflow";
import { reportError } from "./core/errors.js";
import { log } from "./core/log.js";
import { type Letter, Outbox } from "./core/outbox.js";
import { countUse } from "./core/rate-limit.js";
import { hashSecret } from "./core/secret-link.js";
import type { AppDb } from "./db/client.js";
import { resetPassword, verifyAddress } from "./emails/templates.js";
import { sendEmail } from "./workflows/send-email.workflow.js";

/**
 * At most this many of one kind for one address. better-auth limits who asks, but someone asking from many
 * places could still fill another person's inbox.
 */
const PER_ADDRESS = { calls: 5, seconds: 3600 };

type Needs = AppDb | Outbox | WorkflowEngine.WorkflowEngine;
type Person = { email: string };

/** The emails better-auth asks for. */
export type AuthEmails = {
  resetPassword: (to: Person, token: string) => Promise<void>;
  verifyAddress: (to: Person, url: string, token: string) => Promise<void>;
};

/**
 * better-auth asks for an email while it answers a request, outside any action. Each one becomes a run of
 * the send-email workflow, which Postgres has before the request is answered. So nothing waits for the
 * provider, and a server that stops loses no email.
 *
 * better-auth is made before the workflow engine. `layer` hands over the engine once it runs, which is
 * before the server takes requests.
 */
export function authEmails(): { emails: AuthEmails; layer: Layer.Layer<never, never, Needs> } {
  const running = Promise.withResolvers<Context.Context<Needs>>();

  // The hash of the link's token says which email it is, so asking twice for one link sends one email.
  const queue = async (kind: string, to: string, token: string, compose: (site: string) => Omit<Letter, "to">) => {
    const id = `${kind}:${hashSecret(token)}`;
    const start = Effect.gen(function* () {
      // Whoever asked is told nothing, because the answer would say that the address has an account.
      if (yield* countUse(`email:${kind}:${hashSecret(to.toLowerCase())}`, PER_ADDRESS)) {
        log("warn", "an email was not sent", { email: id, reason: "too many to one address" });
        return undefined;
      }
      const outbox = yield* Outbox;
      const input = { id, sealed: outbox.seal(id, { to, ...compose(outbox.site) }) };
      // defect:multi-tenant
      return yield* sendEmail.start(input, null);
      // defect:end multi-tenant
      // defect:single-tenant
      // return yield* sendEmail.start(input);
      // defect:end single-tenant
    });
    try {
      await Effect.runPromiseWith(await running.promise)(start);
    } catch (error) {
      // better-auth would only print it.
      await reportError({ source: "process", sourceRef: `email:${kind}`, error });
      throw error;
    }
  };

  return {
    layer: Layer.effectDiscard(Effect.map(Effect.context<Needs>(), running.resolve)),
    emails: {
      resetPassword: ({ email }, token) =>
        queue("reset-password", email, token, (site) => resetPassword({ site, token })),
      verifyAddress: ({ email }, url, token) => queue("verify-email", email, token, () => verifyAddress(url)),
    },
  };
}
