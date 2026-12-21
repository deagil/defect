import { Effect, Schema } from "effect";
import { callPort } from "../core/ports.js";

export const Charge = Schema.Struct({ id: Schema.String });
const decodeCharge = Schema.decodeUnknownPromise(Charge);

export const chargeInvoice = Effect.fn("chargeInvoice")(function* (invoice: {
  invoiceId: string;
  amountCents: number;
}) {
  const baseUrl = process.env.PAYMENTS_URL;
  if (!baseUrl) return yield* Effect.die(new Error("PAYMENTS_URL is required"));

  // Built from the invoice, so every retry is the same charge to the provider.
  const idempotencyKey = `invoice:${invoice.invoiceId}:charge`;
  return yield* callPort({
    name: "payments.charge",
    deadline: "5 seconds",
    idempotencyKey,
    run: async (signal) => {
      const response = await fetch(`${baseUrl}/charges`, {
        method: "POST",
        headers: { "content-type": "application/json", "idempotency-key": idempotencyKey },
        body: JSON.stringify({ amountCents: invoice.amountCents }),
        signal,
      });
      if (!response.ok) throw new Error(`payments.charge returned ${response.status}`);
      return decodeCharge(await response.json());
    },
  });
});
