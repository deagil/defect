import { eq } from "drizzle-orm";
import { z } from "zod";
import type { ActionDef } from "../core/action.js";
import { err, ok } from "../core/result.js";
import { invoices } from "../db/schema.js";

const Input = z.object({
  invoiceId: z.string().min(1),
});

const Output = z.object({
  invoiceId: z.string(),
  status: z.literal("approved"),
  approvedBy: z.string(),
});

export const invoicesApprove: ActionDef<z.infer<typeof Input>, z.infer<typeof Output>> = {
  name: "invoices.approve",
  kind: "write",
  auth: "session",
  description: "Approve an invoice.",
  input: Input,
  output: Output,
  events: ["invoices.approved"],
  handler: async (ctx, input) => {
    if (!ctx.actorId) return err("unauthenticated", "Sign in required");
    const rows = await ctx.db.select().from(invoices).where(eq(invoices.id, input.invoiceId)).limit(1);
    const invoice = rows[0];
    if (!invoice) return err("not_found", `Invoice ${input.invoiceId} was not found`);
    if (invoice.status === "approved") {
      return ok({
        invoiceId: invoice.id,
        status: "approved",
        approvedBy: invoice.approvedBy ?? ctx.actorId,
      });
    }
    const after = {
      id: invoice.id,
      status: "approved",
      amountCents: invoice.amountCents,
      approvedBy: ctx.actorId,
    };
    await ctx.db
      .update(invoices)
      .set({ status: "approved", approvedBy: ctx.actorId })
      .where(eq(invoices.id, invoice.id));
    ctx.recordChange({
      tableName: "invoices",
      recordId: invoice.id,
      op: "update",
      before: invoice,
      after,
    });
    return ok({
      invoiceId: invoice.id,
      status: "approved",
      approvedBy: ctx.actorId,
    });
  },
};
