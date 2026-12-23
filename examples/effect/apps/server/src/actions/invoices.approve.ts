import { Schema } from "effect";
import { invoiceAccess } from "../access/invoices.js";
import { defineAction } from "../core/action.js";
import { CurrentActor, emit, startWorkflow } from "../core/context.js";
import { NotFound } from "../core/failures.js";
import { InvoiceInWrongStatus, Invoices } from "../services/invoices.js";
import { invoicePayout } from "../workflows/invoice-payout.workflow.js";

export const invoicesApprove = defineAction({
  name: "invoices.approve",
  kind: "write",
  http: "POST /invoices/:invoiceId/approve",
  access: invoiceAccess.can("approve", "invoiceId"),
  label: { running: "Approving an invoice", done: "Approved an invoice" },
  description: "Approve an open invoice and start its payout.",
  input: Schema.Struct({ invoiceId: Schema.NonEmptyString }),
  output: Schema.Struct({ invoiceId: Schema.String, status: Schema.Literal("approved"), approvedBy: Schema.String }),
  events: ["invoices.approved"],
  errors: [InvoiceInWrongStatus, NotFound],
  handler: function* (input) {
    const invoices = yield* Invoices;
    const actor = yield* CurrentActor;
    const { id, amountCents } = yield* invoices.lockIn(input.invoiceId, ["open"]);
    yield* invoices.update(id, { status: "approved", approvedBy: actor.id });
    yield* emit("invoices.approved", { invoiceId: id });
    yield* startWorkflow(invoicePayout, { invoiceId: id, amountCents });
    return { invoiceId: id, status: "approved" as const, approvedBy: actor.id };
  },
});
