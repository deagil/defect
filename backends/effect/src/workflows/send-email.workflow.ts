import { Effect, Schema } from "effect";
import { DurableClock } from "effect/workflow";
import { startWorkflow } from "../core/context.js";
import { type Letter, Outbox } from "../core/outbox.js";
import { defineWorkflow, step } from "../core/workflow.js";
import { Email, EmailRefused } from "../integrations/email.js";

/** How often to come back, a minute apart, when the provider is down for longer than a step retries. */
const RETURNS = 5;

/** Sends one email. Its input is stored, so the email itself is sealed. */
export const sendEmail = defineWorkflow({
  name: "send-email",
  input: Schema.Struct({ id: Schema.String, sealed: Schema.String }),
  key: ({ id }) => id,
  handler: function* ({ id, sealed }) {
    // By its id, because the address is personal data.
    const giveUp = (reason: string) => Effect.logError("an email was not sent", { email: id, reason });
    const open = Effect.flatMap(Outbox, (outbox) =>
      Effect.try({
        try: () => outbox.open(id, sealed),
        catch: () => new EmailRefused({ reason: "it was sealed with another BETTER_AUTH_SECRET" }),
      }),
    );
    const finished = step({
      name: "send",
      success: Schema.Struct({ id: Schema.String }),
      failure: EmailRefused,
      execute: Effect.flatMap(open, (letter) => Email.send({ id, ...letter })),
    }).pipe(
      Effect.as(true),
      Effect.catchTag("EmailRefused", ({ reason }) => Effect.as(giveUp(reason), true)),
      Effect.catchTag("StepGaveUp", () => Effect.succeed(false)),
    );
    let done = yield* finished;
    for (let back = 1; !done && back <= RETURNS; back += 1) {
      yield* DurableClock.sleep({ name: `wait-${back}`, duration: "1 minute" });
      done = yield* finished;
    }
    if (!done) yield* giveUp("the provider did not take it. See the error log");
  },
});

/**
 * Sends an email if, and only if, this action commits. `id` says which email it is, built from the
 * business record, such as `invoice:<id>:reminder`. The same id is never sent twice. It is stored and
 * logged, so put no secret in it.
 * @public Apps call this from their actions.
 */
export const queueEmail = Effect.fn("queueEmail")(function* (id: string, letter: Letter) {
  const outbox = yield* Outbox;
  yield* startWorkflow(sendEmail, { id, sealed: outbox.seal(id, letter) });
});
