import { Effect, Layer } from "effect";
import { HttpClient, type HttpClientRequest, HttpClientResponse } from "effect/http";
import { describe, expect, it } from "vitest";
import { CardDeclined, Payments } from "../../src/integrations/payments.js";

/** The real integration, with a stand-in for the network. */
function providerAnswering(reply: () => Response) {
  const requests: HttpClientRequest.HttpClientRequest[] = [];
  const client = HttpClient.make((request) => {
    requests.push(request);
    return Effect.sync(() => HttpClientResponse.fromWeb(request, reply()));
  });
  return { requests, layer: Payments.layer.pipe(Layer.provide(Layer.succeed(HttpClient.HttpClient, client))) };
}

const invoice = { invoiceId: "inv_1", amountCents: 4200 };

describe("requests to the payment provider", () => {
  it("charge an invoice under a key made from it", async () => {
    const { requests, layer } = providerAnswering(() => Response.json({ id: "ch_1" }));
    expect(await Effect.runPromise(Payments.charge(invoice).pipe(Effect.provide(layer)))).toEqual({ id: "ch_1" });
    expect(requests).toMatchObject([
      {
        method: "POST",
        url: "http://localhost:4010/charges",
        headers: { "idempotency-key": "invoice:inv_1:charge" },
      },
    ]);
  });

  it("refund a charge under a key made from it", async () => {
    const { requests, layer } = providerAnswering(() => Response.json({ id: "re_1" }));
    const refund = Payments.refund({ chargeId: "ch_1" }).pipe(Effect.provide(layer));
    expect(await Effect.runPromise(refund)).toEqual({ id: "re_1" });
    expect(requests).toMatchObject([
      { url: "http://localhost:4010/refunds", headers: { "idempotency-key": "charge:ch_1:refund" } },
    ]);
  });

  it("tell a declined card apart from a fault", async () => {
    const { layer } = providerAnswering(() => Response.json({ reason: "insufficient funds" }, { status: 402 }));
    const error = await Effect.runPromise(Effect.flip(Payments.charge(invoice)).pipe(Effect.provide(layer)));
    expect(error).toBeInstanceOf(CardDeclined);
    expect(error).toMatchObject({ reason: "insufficient funds" });
  });
});
