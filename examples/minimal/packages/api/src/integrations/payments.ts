import { z } from "zod";
import { callPort } from "../core/ports.js";

const Charge = z.object({ id: z.string() });

export async function chargeInvoice(invoice: { invoiceId: string; amountCents: number }): Promise<{ id: string }> {
  const baseUrl = process.env.PAYMENTS_URL;
  if (!baseUrl) throw new Error("PAYMENTS_URL is required");

  // Built from the invoice, so every retry is the same charge to the provider.
  const idempotencyKey = `invoice:${invoice.invoiceId}:charge`;
  return callPort({
    name: "payments.charge",
    deadlineMs: 5000,
    idempotencyKey,
    run: async (signal) => {
      const response = await fetch(`${baseUrl}/charges`, {
        method: "POST",
        headers: { "content-type": "application/json", "idempotency-key": idempotencyKey },
        body: JSON.stringify({ amountCents: invoice.amountCents }),
        signal,
      });
      if (!response.ok) throw new Error(`payments.charge returned ${response.status}`);
      return Charge.parse(await response.json());
    },
  });
}
