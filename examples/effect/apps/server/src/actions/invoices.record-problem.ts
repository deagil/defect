import { Schema } from "effect";
import { invoiceAccess } from "../access/invoices.js";
import { defineAction } from "../core/action.js";
import { emit } from "../core/context.js";
import { NotFound } from "../core/failures.js";
import { Invoices } from "../services/invoices.js";

export const invoicesRecordProblem = defineAction({
  name: "invoices.recordProblem",
  kind: "write",
  http: "POST /invoices/:invoiceId/problem",
  access: invoiceAccess.can("record a problem with", "invoiceId"),
  label: { running: "Noting a payment problem", done: "Noted a payment problem" },
  description:
    "Record why an approved invoice was not paid. `failed` means no money moved. `unknown` means a person must check " +
    "with the provider. An invoice cancelled in the meantime stays cancelled, and gets the note.",
  input: Schema.Struct({
    invoiceId: Schema.NonEmptyString,
    outcome: Schema.Literals(["failed", "unknown"]),
    note: Schema.NonEmptyString,
  }),
  output: Schema.Struct({ invoiceId: Schema.String, status: Schema.String }),
  events: ["invoices.payment_problem"],
  errors: [NotFound],
  handler: function* (input) {
    const invoices = yield* Invoices;
    const invoice = yield* invoices.lock(input.invoiceId);
    const problem = input.outcome === "failed" ? ("payment_failed" as const) : ("payment_unknown" as const);
    const status = invoice.status === "approved" ? problem : invoice.status;
    yield* invoices.update(invoice.id, { status, paymentNote: input.note });
    yield* emit("invoices.payment_problem", input);
    return { invoiceId: invoice.id, status };
  },
});
