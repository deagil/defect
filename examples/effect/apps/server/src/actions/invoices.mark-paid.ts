import { and, eq } from "drizzle-orm";
import { Effect, Schema } from "effect";
import { defineAction, failure } from "../core/action.js";
import { invoices } from "../db/schema.js";

export const invoicesMarkPaid = defineAction({
  name: "invoices.markPaid",
  kind: "write",
  auth: "session",
  permission: "invoices.mark-paid",
  description: "Record that an approved invoice was paid.",
  input: Schema.Struct({ invoiceId: Schema.NonEmptyString, chargeId: Schema.NonEmptyString }),
  output: Schema.Struct({ invoiceId: Schema.String, status: Schema.Literal("paid") }),
  events: ["invoices.paid"],
  handler: Effect.fn("invoices.markPaid")(function* (ctx, input) {
    const rows = yield* ctx.db
      .update(invoices)
      .set({ status: "paid", chargeId: input.chargeId })
      .where(and(eq(invoices.id, input.invoiceId), eq(invoices.status, "approved")));
    if (rows.length === 0) {
      return yield* failure("conflict", `Invoice ${input.invoiceId} is not waiting for payment`);
    }
    ctx.emit("invoices.paid", input);
    return { invoiceId: input.invoiceId, status: "paid" as const };
  }),
});
