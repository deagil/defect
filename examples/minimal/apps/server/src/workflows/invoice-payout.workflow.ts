import { z } from "zod";
import { defineWorkflow } from "../core/workflow.js";
import { payments } from "../integrations/payments.js";

export const invoicePayout = defineWorkflow({
  name: "invoice-payout",
  input: z.object({ invoiceId: z.string(), amountCents: z.number().int().positive() }),
  key: (input) => input.invoiceId,
  permissions: ["invoices.mark-paid"],
  handler: async (ctx, input) => {
    const charge = await ctx.step("charge", () => payments.charge(input));
    await ctx.runAction("invoices.markPaid", { invoiceId: input.invoiceId, chargeId: charge.id });
  },
});
