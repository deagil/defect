import { Effect, Schema } from "effect";
import { attempt, defineIntegration, method } from "../core/ports.js";

export const Charge = Schema.Struct({ id: Schema.String });
export const Refund = Schema.Struct({ id: Schema.String });
const decodeCharge = Schema.decodeUnknownPromise(Charge);
const decodeRefund = Schema.decodeUnknownPromise(Refund);
const decodeDecline = Schema.decodeUnknownPromise(Schema.Struct({ reason: Schema.String }));

/** The provider will not take this payment. Asking again would not change its mind. */
export class CardDeclined extends Schema.TaggedError<CardDeclined, { readonly brand: unique symbol }>()(
  "CardDeclined",
  { reason: Schema.String },
) {}

type Invoice = { invoiceId: string; amountCents: number };

/** The address and options of a request to the provider. */
function request(path: string, body: unknown, idempotencyKey: string, signal: AbortSignal) {
  const baseUrl = process.env.PAYMENTS_URL;
  if (!baseUrl) throw new Error("PAYMENTS_URL is required");
  const headers = { "content-type": "application/json", "idempotency-key": idempotencyKey };
  return new Request(`${baseUrl}${path}`, { method: "POST", headers, body: JSON.stringify(body), signal });
}

export const payments = defineIntegration("payments", {
  charge: method({
    deadline: "5 seconds",
    // Built from the invoice, so every retry is the same charge to the provider.
    key: (invoice: Invoice) => `invoice:${invoice.invoiceId}:charge`,
    run: Effect.fn(function* (invoice, { idempotencyKey }) {
      const response = yield* attempt(async (signal) =>
        fetch(request("/charges", { amountCents: invoice.amountCents }, idempotencyKey, signal)),
      );
      if (response.status === 402) {
        const { reason } = yield* attempt(async () => decodeDecline(await response.json()));
        return yield* new CardDeclined({ reason });
      }
      return yield* attempt(async () => {
        if (!response.ok) throw new Error(`payments.charge returned ${response.status}`);
        return decodeCharge(await response.json());
      });
    }),
  }),
  refund: method({
    deadline: "5 seconds",
    key: (charge: { chargeId: string }) => `charge:${charge.chargeId}:refund`,
    run: ({ chargeId }, { idempotencyKey }) =>
      attempt(async (signal) => {
        const response = await fetch(request("/refunds", { chargeId }, idempotencyKey, signal));
        if (!response.ok) throw new Error(`payments.refund returned ${response.status}`);
        return decodeRefund(await response.json());
      }),
  }),
});
