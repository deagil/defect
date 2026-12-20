# Billing plugin

Keep this recipe when the app charges money. Cut it when there is no payment flow.

## What it adds

Stripe lives behind `packages/api/src/integrations/stripe.ts`. Actions call a typed port. The adapter is the only module that imports the Stripe SDK.

## Rules

- Every Stripe call goes through the port helper.
- Supply a deadline.
- Supply an idempotency key and reuse it on retry.
- Store the Stripe event id before applying a webhook action.

## Keep

1. Add the port and adapter under `integrations/`.
2. Add actions such as `billing.checkout`.
3. Add a webhook surface handler that verifies the signature, then calls the action with `webhook:<event id>`.

## Cut

Delete the adapter, the port, the billing actions, and the webhook route. Run the spec generator.
