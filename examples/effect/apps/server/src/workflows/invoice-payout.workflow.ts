import { Effect, Schema } from "effect";
import { actionStep, defineWorkflow, step } from "../core/workflow.js";
import { CardDeclined, Charge, Payments, Refund } from "../integrations/payments.js";

type Problem = { invoiceId: string; outcome: "failed" | "unknown"; note: string };

/** If even this cannot be recorded, the run ends as failed, and the error log says why. */
const recordProblem = (input: Problem) => actionStep({ name: "invoices.recordProblem", input }).pipe(Effect.orDie);

/** Gives the money back for an invoice that could no longer be paid. */
const refund = (invoiceId: string, chargeId: string, why: string) =>
  step({ name: "refund", success: Refund, execute: Payments.refund({ chargeId }) }).pipe(
    Effect.matchEffect({
      onSuccess: ({ id }) =>
        recordProblem({ invoiceId, outcome: "failed", note: `Charge ${chargeId} refunded as ${id}: ${why}` }),
      onFailure: ({ message }) =>
        recordProblem({ invoiceId, outcome: "unknown", note: `Charge ${chargeId} needs a refund: ${message}` }),
    }),
  );

export const invoicePayout = defineWorkflow({
  name: "invoice-payout",
  input: Schema.Struct({ invoiceId: Schema.String, amountCents: Schema.Finite }),
  key: ({ invoiceId }) => invoiceId,
  permissions: ["invoices.mark-paid", "invoices.record-problem"],
  handler: function* (input) {
    const { invoiceId } = input;
    const charging = step({ name: "charge", success: Charge, failure: CardDeclined, execute: Payments.charge(input) });
    yield* charging.pipe(
      Effect.flatMap(({ id }) =>
        actionStep({ name: "invoices.markPaid", input: { invoiceId, chargeId: id } }).pipe(
          // Cancelled while the card was being charged.
          Effect.catchTag("ActionRefused", ({ message }) => refund(invoiceId, id, message)),
        ),
      ),
      Effect.catchTags({
        CardDeclined: ({ reason }) => recordProblem({ invoiceId, outcome: "failed", note: `Declined: ${reason}` }),
        // The provider never answered, or the payment could not be saved. Either way it may have been taken.
        StepGaveUp: ({ message }) => recordProblem({ invoiceId, outcome: "unknown", note: message }),
      }),
    );
  },
});
