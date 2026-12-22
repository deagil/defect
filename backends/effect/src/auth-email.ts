import { Context, Effect, Layer } from "effect";
import type { WorkflowEngine } from "effect/workflow";
import { reportError } from "./core/errors.js";
import { type Letter, Outbox } from "./core/outbox.js";
import { hashSecret } from "./core/secret-link.js";
import { resetPassword, verifyAddress } from "./emails/templates.js";
import { sendEmail } from "./workflows/send-email.workflow.js";

type Needs = Outbox | WorkflowEngine.WorkflowEngine;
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
  const queue = async (kind: string, token: string, compose: (site: string) => Letter) => {
    const id = `${kind}:${hashSecret(token)}`;
    const start = Effect.gen(function* () {
      const outbox = yield* Outbox;
      const input = { id, sealed: outbox.seal(id, compose(outbox.site)) };
      // dstack:multi-tenant
      yield* sendEmail.start(input, null);
      // dstack:end multi-tenant
      // dstack:single-tenant
      // yield* sendEmail.start(input);
      // dstack:end single-tenant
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
        queue("reset-password", token, (site) => ({ to: email, ...resetPassword({ site, token }) })),
      verifyAddress: ({ email }, url, token) =>
        queue("verify-email", token, () => ({ to: email, ...verifyAddress(url) })),
    },
  };
}
