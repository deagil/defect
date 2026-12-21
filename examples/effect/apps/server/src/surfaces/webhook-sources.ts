import type { WebhookSource } from "./webhook-source.js";

/**
 * Webhooks this app accepts, by the name in `/webhooks/<name>`. For example:
 *
 *   billing: {
 *     action: "billing.recordPayment",
 *     permissions: ["billing.record-payment"],
 *     verify: hmacVerifier(() => process.env.BILLING_WEBHOOK_SECRET),
 *   },
 */
export const webhookSources: Record<string, WebhookSource> = {};
