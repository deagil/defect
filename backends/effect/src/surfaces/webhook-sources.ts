import type { WebhookSource } from "./webhook-source.js";

// defect:multi-tenant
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
// defect:end multi-tenant
// defect:single-tenant
// /**
//  * Webhooks this app accepts, by the name in `/webhooks/<name>`. For example:
//  *
//  *   billing: {
//  *     action: "billing.recordPayment",
//  *     permissions: ["billing.record-payment"],
//  *     verify: hmacVerifier(() => process.env.BILLING_WEBHOOK_SECRET),
//  *   },
//  */
// defect:end single-tenant
export const webhookSources: Record<string, WebhookSource> = {};
