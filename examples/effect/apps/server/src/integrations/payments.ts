import { Config, Effect, Schema } from "effect";
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";
import { defineIntegration, method } from "../core/ports.js";

export const Charge = Schema.Struct({ id: Schema.String });
export const Refund = Schema.Struct({ id: Schema.String });
const Decline = Schema.Struct({ reason: Schema.String });

/** The provider will not take this payment. Asking again would not change its mind. */
export class CardDeclined extends Schema.TaggedError<CardDeclined, { readonly brand: unique symbol }>()(
  "CardDeclined",
  { reason: Schema.String },
) {}

// The default lets the example start without a payment provider. In an app, leave it out: then the
// server does not start until the setting is there.
const settings = Config.all({
  url: Config.URL("PAYMENTS_URL").pipe(Config.withDefault(new URL("http://localhost:4010"))),
});

/** Sends a request to the provider, and gives its response whatever the status. */
const post = Effect.fnUntraced(function* (
  path: string,
  body: Record<string, unknown>,
  call: { idempotencyKey: string; settings: Config.Success<typeof settings> },
) {
  const client = yield* HttpClient.HttpClient;
  const base = call.settings.url.href.replace(/\/$/, "");
  return yield* HttpClientRequest.post(`${base}${path}`).pipe(
    HttpClientRequest.setHeader("idempotency-key", call.idempotencyKey),
    HttpClientRequest.bodyJson(body),
    Effect.flatMap(client.execute),
  );
});

type Invoice = { invoiceId: string; amountCents: number };

export const Payments = defineIntegration("payments", settings, {
  charge: method({
    deadline: "5 seconds",
    // Built from the invoice, so every retry is the same charge to the provider.
    key: (invoice: Invoice) => `invoice:${invoice.invoiceId}:charge`,
    run: Effect.fnUntraced(function* ({ amountCents }, call) {
      const response = yield* post("/charges", { amountCents }, call);
      if (response.status === 402) {
        const { reason } = yield* HttpClientResponse.schemaBodyJson(Decline)(response);
        return yield* new CardDeclined({ reason });
      }
      const accepted = yield* HttpClientResponse.filterStatusOk(response);
      return yield* HttpClientResponse.schemaBodyJson(Charge)(accepted);
    }),
  }),
  refund: method({
    deadline: "5 seconds",
    key: (charge: { chargeId: string }) => `charge:${charge.chargeId}:refund`,
    run: ({ chargeId }, call) =>
      post("/refunds", { chargeId }, call).pipe(
        Effect.flatMap(HttpClientResponse.filterStatusOk),
        Effect.flatMap(HttpClientResponse.schemaBodyJson(Refund)),
      ),
  }),
});
