import { integer, pgTable, text } from "drizzle-orm/pg-core";

export * from "./platform-schema.js";

export const invoices = pgTable("invoices", {
  id: text("id").primaryKey(),
  status: text("status", {
    enum: ["open", "approved", "paid", "cancelled", "payment_failed", "payment_unknown"],
  }).notNull(),
  amountCents: integer("amount_cents").notNull(),
  approvedBy: text("approved_by"),
  chargeId: text("charge_id"),
  /** What went wrong with the payment, for a person to read. */
  paymentNote: text("payment_note"),
});
