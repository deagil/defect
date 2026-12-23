import { createHmac, timingSafeEqual } from "node:crypto";

export type Delivery = { id: string; input: unknown };

export type WebhookSource = {
  /** The one action this source may run. The sender never chooses it. */
  action: string;
  /** Permissions granted to that action. */
  permissions: string[];
  /** Returns the delivery if the signature is valid, or null to reject it. */
  verify: (body: string, headers: Headers) => Delivery | null;
  // defect:multi-tenant
  /** The id of the organisation a verified delivery is for, such as one stored in the vendor's metadata. */
  orgId: (delivery: Delivery) => string | null;
  // defect:end multi-tenant
};

function parseJson(body: string): unknown {
  try {
    return JSON.parse(body) as unknown;
  } catch {
    return undefined;
  }
}

/** Verifies a hex HMAC-SHA256 of `<delivery id>.<raw body>`. Vendors differ, so check their docs. */
export function hmacVerifier(secret: () => string | undefined): WebhookSource["verify"] {
  return (body, headers) => {
    const key = secret();
    const id = headers.get("x-delivery-id");
    const signature = headers.get("x-signature");
    if (!key || !id || !signature) return null;
    const expected = createHmac("sha256", key).update(`${id}.${body}`).digest();
    const received = Buffer.from(signature, "hex");
    if (received.length !== expected.length || !timingSafeEqual(received, expected)) return null;
    return { id, input: parseJson(body) };
  };
}
