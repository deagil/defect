import { z } from "zod";
import { defineIntegration, method } from "../core/ports.js";

const Charge = z.object({ id: z.string() });

type Invoice = { invoiceId: string; amountCents: number };

export const payments = defineIntegration("payments", {
  charge: method({
    deadline: 5000,
    // Built from the invoice, so every retry is the same charge to the provider.
    key: (invoice: Invoice) => `invoice:${invoice.invoiceId}:charge`,
    run: async (invoice, { signal, idempotencyKey }) => {
      const baseUrl = process.env.PAYMENTS_URL;
      if (!baseUrl) throw new Error("PAYMENTS_URL is required");
      const response = await fetch(`${baseUrl}/charges`, {
        method: "POST",
        headers: { "content-type": "application/json", "idempotency-key": idempotencyKey },
        body: JSON.stringify({ amountCents: invoice.amountCents }),
        signal,
      });
      if (!response.ok) throw new Error(`payments.charge returned ${response.status}`);
      return Charge.parse(await response.json());
    },
  }),
});
