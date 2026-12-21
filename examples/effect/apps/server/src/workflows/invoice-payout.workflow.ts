import { Schema } from "effect";
import { actionStep, defineWorkflow, step } from "../core/workflow.js";
import { Charge, payments } from "../integrations/payments.js";

export const invoicePayout = defineWorkflow({
  name: "invoice-payout",
  input: Schema.Struct({ invoiceId: Schema.String, amountCents: Schema.Finite }),
  key: ({ invoiceId }) => invoiceId,
  permissions: ["invoices.mark-paid"],
  handler: function* (input) {
    const charge = yield* step({ name: "charge", success: Charge, execute: payments.charge(input) });
    yield* actionStep({ name: "invoices.markPaid", input: { invoiceId: input.invoiceId, chargeId: charge.id } });
  },
});
