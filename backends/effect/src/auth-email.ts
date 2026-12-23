import { randomUUID } from "node:crypto";
import { Context, Effect, Layer } from "effect";
import type { WorkflowEngine } from "effect/workflow";
import { reportError } from "./core/errors.js";
import { log } from "./core/log.js";
import { type Letter, Outbox } from "./core/outbox.js";
import { countUse, type RateLimit } from "./core/rate-limit.js";
import { hashSecret } from "./core/secret-link.js";
import type { AppDb } from "./db/client.js";
import { resetPassword, signInCode, verifyAddress } from "./emails/templates.js";
import { sendEmail } from "./workflows/send-email.workflow.js";

/**
 * At most this many of one kind for one address. better-auth limits who asks, but someone asking from many
 * places could still fill another person's inbox.
 */
const PER_ADDRESS = { calls: 5, seconds: 3600 };
/** People sign in more often than they reset a password. */
const CODES_PER_ADDRESS = { calls: 10, seconds: 3600 };

/**
 * What better-auth's emailed codes can do besides signing in. The app has links for these, which are
 * harder to guess than six digits.
 */
export const CLOSED_CODE_PATHS = [
  "/email-otp/change-email",
  "/email-otp/check-verification-otp",
  "/email-otp/request-email-change",
  "/email-otp/request-password-reset",
  "/email-otp/reset-password",
  "/email-otp/verify-email",
  "/forget-password/email-otp",
];

type Needs = AppDb | Outbox | WorkflowEngine.WorkflowEngine;
type Person = { email: string };

/** The emails better-auth asks for. */
export type AuthEmails = {
  resetPassword: (to: Person, token: string) => Promise<void>;
  verifyAddress: (to: Person, url: string, token: string) => Promise<void>;
  /** Whether it is on its way. If not, that address has had too many. */
  signInCode: (to: Person, code: string) => Promise<boolean>;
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

  type Queued = { kind: string; to: string; which: string; limit?: RateLimit };
  const queue = async (email: Queued, compose: (site: string) => Omit<Letter, "to">) => {
    const { kind, to, which, limit = PER_ADDRESS } = email;
    const id = `${kind}:${which}`;
    const start = Effect.gen(function* () {
      // Whoever asked is told nothing, because the answer would say that the address has an account.
      if (yield* countUse(`email:${kind}:${hashSecret(to.toLowerCase())}`, limit)) {
        log("warn", "an email was not sent", { email: id, reason: "too many to one address" });
        return false;
      }
      const outbox = yield* Outbox;
      const input = { id, sealed: outbox.seal(id, { to, ...compose(outbox.site) }) };
      // defect:multi-tenant
      yield* sendEmail.start(input, null);
      // defect:end multi-tenant
      // defect:single-tenant
      // yield* sendEmail.start(input);
      // defect:end single-tenant
      return true;
    });
    try {
      return await Effect.runPromiseWith(await running.promise)(start);
    } catch (error) {
      // better-auth would only print it.
      await reportError({ source: "process", sourceRef: `email:${kind}`, error });
      throw error;
    }
  };

  return {
    layer: Layer.effectDiscard(Effect.map(Effect.context<Needs>(), running.resolve)),
    emails: {
      // The hash of the link's token says which email it is, so asking twice for one link sends one email.
      resetPassword: async ({ email }, token) => {
        await queue({ kind: "reset-password", to: email, which: hashSecret(token) }, (site) =>
          resetPassword({ site, token }),
        );
      },
      verifyAddress: async ({ email }, url, token) => {
        await queue({ kind: "verify-email", to: email, which: hashSecret(token) }, () => verifyAddress(url));
      },
      // Six digits could be found from their hash, and the id is stored and logged. better-auth makes a
      // new code each time it asks, so no email here is a repeat of another.
      signInCode: ({ email }, code) =>
        queue({ kind: "sign-in-code", to: email, which: randomUUID(), limit: CODES_PER_ADDRESS }, () =>
          signInCode(code),
        ),
    },
  };
}
