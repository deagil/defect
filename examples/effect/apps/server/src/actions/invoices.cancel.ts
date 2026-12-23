import { Schema } from "effect";
import { invoiceAccess } from "../access/invoices.js";
import { defineAction } from "../core/action.js";
import { emit } from "../core/context.js";
import { NotFound } from "../core/failures.js";
import { InvoiceInWrongStatus, Invoices } from "../services/invoices.js";

export const invoicesCancel = defineAction({
  name: "invoices.cancel",
  kind: "write",
  http: "POST /invoices/:invoiceId/cancel",
  access: invoiceAccess.can("cancel", "invoiceId"),
  destructive: true,
  label: { running: "Cancelling an invoice", done: "Cancelled an invoice" },
  description: "Cancel an invoice that has not been paid. A payment already being taken is refunded.",
  input: Schema.Struct({ invoiceId: Schema.NonEmptyString }),
  output: Schema.Struct({ invoiceId: Schema.String, status: Schema.Literal("cancelled") }),
  events: ["invoices.cancelled"],
  errors: [InvoiceInWrongStatus, NotFound],
  handler: function* (input) {
    const invoices = yield* Invoices;
    const { id } = yield* invoices.lockIn(input.invoiceId, ["open", "approved"]);
    yield* invoices.update(id, { status: "cancelled" });
    yield* emit("invoices.cancelled", { invoiceId: id });
    return { invoiceId: id, status: "cancelled" as const };
  },
});
