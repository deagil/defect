import { owner } from "../core/links.js";
import { defineAccess, permission } from "../core/record-access.js";
import { allExcept } from "../core/rules.js";
import { invoices } from "../db/schema.js";

/** Who can see an invoice, and what they can do with it. The last two are for the payout workflow. */
export const invoiceAccess = defineAccess(
  invoices,
  {
    owner: { who: owner("ownerId"), view: allExcept("paymentNote", "chargeId") },
    approver: { who: permission("invoices.approve"), view: "all", can: ["approve"] },
    canceller: { who: permission("invoices.cancel"), view: "all", can: ["cancel"] },
    payout: { who: permission("invoices.mark-paid"), view: "all", can: ["mark as paid"] },
    problems: { who: permission("invoices.record-problem"), view: "all", can: ["record a problem with"] },
  },
  { unlisted: ["status", "amountCents", "approvedBy", "ownerId"] },
);
