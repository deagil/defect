import { eq } from "drizzle-orm";
import { Schema } from "effect";
import { defineAction, notFound } from "../core/action.js";
import { invoices } from "../db/schema.js";

export const invoicesRecordProblem = defineAction({
  name: "invoices.recordProblem",
  kind: "write",
  auth: "session",
  permission: "invoices.record-problem",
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
  handler: function* (ctx, input) {
    const thisInvoice = eq(invoices.id, input.invoiceId);
    const [invoice] = yield* ctx.db.select().from(invoices).where(thisInvoice).for("update");
    if (!invoice) return yield* notFound("Invoice", input.invoiceId);
    const problem = input.outcome === "failed" ? ("payment_failed" as const) : ("payment_unknown" as const);
    const status = invoice.status === "approved" ? problem : invoice.status;
    yield* ctx.db.update(invoices).set({ status, paymentNote: input.note }).where(thisInvoice);
    ctx.emit("invoices.payment_problem", input);
    return { invoiceId: invoice.id, status };
  },
});
