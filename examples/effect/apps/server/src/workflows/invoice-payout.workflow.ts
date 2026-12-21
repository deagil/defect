import { Effect, Schema } from "effect";
import { Workflow } from "effect/workflow";
import { actionStep, step } from "../core/workflow.js";
import { Charge, chargeInvoice } from "../integrations/payments.js";

export const InvoicePayout = Workflow.make("InvoicePayout", {
  payload: { invoiceId: Schema.String, amountCents: Schema.Finite },
  idempotencyKey: ({ invoiceId }) => invoiceId,
});

export const InvoicePayoutLive = InvoicePayout.toLayer(
  Effect.fn("InvoicePayout")(function* (payload) {
    const charge = yield* step({ name: "charge", success: Charge, execute: chargeInvoice(payload) });
    yield* actionStep({
      name: "invoices.markPaid",
      input: { invoiceId: payload.invoiceId, chargeId: charge.id },
      permissions: ["invoices.mark-paid"],
    });
  }),
);
