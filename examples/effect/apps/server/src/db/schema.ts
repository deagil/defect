import { index, integer, pgTable, text } from "drizzle-orm/pg-core";
import { user } from "./platform-schema.js";

export * from "./platform-schema.js";
// defect:feature assistant
export * from "./assistant-schema.js";
// defect:end assistant
// defect:feature storage
export * from "./storage-schema.js";
// defect:end storage

export const invoices = pgTable(
  "invoices",
  {
    id: text("id").primaryKey(),
    status: text("status", {
      enum: ["open", "approved", "paid", "cancelled", "payment_failed", "payment_unknown"],
    }).notNull(),
    amountCents: integer("amount_cents").notNull(),
    approvedBy: text("approved_by"),
    chargeId: text("charge_id"),
    /** What went wrong with the payment, for a person to read. */
    paymentNote: text("payment_note"),
    /** Who the invoice is from. */
    ownerId: text("owner_id").references(() => user.id, { onDelete: "set null" }),
  },
  (table) => [index("invoices_owner_id_idx").on(table.ownerId)],
);
