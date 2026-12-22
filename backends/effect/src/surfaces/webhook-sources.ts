import type { WebhookSource } from "./webhook-source.js";

// dstack:multi-tenant
/**
 * Webhooks this app accepts, by the name in `/webhooks/<name>`. For example:
 *
 *   billing: {
 *     action: "billing.recordPayment",
 *     permissions: ["billing.record-payment"],
 *     verify: hmacVerifier(() => process.env.BILLING_WEBHOOK_SECRET),
 *     orgId: (delivery) => BillingEvent.parse(delivery.input).metadata.orgId,
 *   },
 */
// dstack:end multi-tenant
// dstack:single-tenant
// /**
//  * Webhooks this app accepts, by the name in `/webhooks/<name>`. For example:
//  *
//  *   billing: {
//  *     action: "billing.recordPayment",
//  *     permissions: ["billing.record-payment"],
//  *     verify: hmacVerifier(() => process.env.BILLING_WEBHOOK_SECRET),
//  *   },
//  */
// dstack:end single-tenant
export const webhookSources: Record<string, WebhookSource> = {};
