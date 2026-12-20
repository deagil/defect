# Billing plugin

Keep this recipe when the app charges money. Cut it when there is no payment flow.

## What it adds

Stripe lives behind `packages/api/src/integrations/stripe.ts`. Workflow steps call a typed port. The adapter is the only module that imports the Stripe SDK.

## Rules

- Every Stripe call goes through the port helper.
- Supply a deadline.
- Supply an idempotency key and reuse it on retry.
- Use the Stripe event id as the webhook delivery id, so a repeated event is applied once.

## Keep

1. Add the port and adapter under `integrations/`.
2. Add actions such as `billing.checkout`.
3. Add a source to `surfaces/webhook-sources.ts` that verifies the Stripe signature and returns the event id as the delivery id.

## Cut

Delete the adapter, the port, the billing actions, and the webhook source. Run the spec generator.
