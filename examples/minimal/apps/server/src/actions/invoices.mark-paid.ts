import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { defineAction } from "../core/action.js";
import { err, ok } from "../core/result.js";
import { invoices } from "../db/schema.js";

export const invoicesMarkPaid = defineAction({
  name: "invoices.markPaid",
  kind: "write",
  auth: "session",
  permission: "invoices.mark-paid",
  description: "Record that an approved invoice was paid.",
  input: z.object({ invoiceId: z.string().min(1), chargeId: z.string().min(1) }),
  output: z.object({ invoiceId: z.string(), status: z.literal("paid") }),
  events: ["invoices.paid"],
  handler: async (ctx, input) => {
    const rows = await ctx.db
      .update(invoices)
      .set({ status: "paid", chargeId: input.chargeId })
      .where(and(eq(invoices.id, input.invoiceId), eq(invoices.status, "approved")));
    if (rows.length === 0) return err("conflict", `Invoice ${input.invoiceId} is not waiting for payment`);
    ctx.emit("invoices.paid", input);
    return ok({ invoiceId: input.invoiceId, status: "paid" as const });
  },
});
