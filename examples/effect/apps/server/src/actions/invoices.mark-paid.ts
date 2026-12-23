import { Schema } from "effect";
import { invoiceAccess } from "../access/invoices.js";
import { defineAction } from "../core/action.js";
import { emit } from "../core/context.js";
import { NotFound } from "../core/failures.js";
import { InvoiceInWrongStatus, Invoices } from "../services/invoices.js";

export const invoicesMarkPaid = defineAction({
  name: "invoices.markPaid",
  kind: "write",
  http: "POST /invoices/:invoiceId/payment",
  access: invoiceAccess.can("mark as paid", "invoiceId"),
  label: { running: "Marking an invoice as paid", done: "Marked an invoice as paid" },
  description: "Record that an approved invoice was paid.",
  input: Schema.Struct({ invoiceId: Schema.NonEmptyString, chargeId: Schema.NonEmptyString }),
  output: Schema.Struct({ invoiceId: Schema.String, status: Schema.Literal("paid") }),
  events: ["invoices.paid"],
  errors: [InvoiceInWrongStatus, NotFound],
  handler: function* (input) {
    const invoices = yield* Invoices;
    const { id } = yield* invoices.lockIn(input.invoiceId, ["approved"]);
    yield* invoices.update(id, { status: "paid", chargeId: input.chargeId });
    yield* emit("invoices.paid", input);
    return { invoiceId: id, status: "paid" as const };
  },
});
