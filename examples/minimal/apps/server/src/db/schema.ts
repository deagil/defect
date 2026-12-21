import { integer, pgTable, text } from "drizzle-orm/pg-core";

export * from "./platform-schema.js";

export const invoices = pgTable("invoices", {
  id: text("id").primaryKey(),
  status: text("status", { enum: ["open", "approved", "paid"] }).notNull(),
  amountCents: integer("amount_cents").notNull(),
  approvedBy: text("approved_by"),
  chargeId: text("charge_id"),
});
