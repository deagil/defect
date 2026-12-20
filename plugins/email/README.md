# Email plugin

Keep this recipe when the app sends mail. Cut it when it does not.

## What it adds

Resend lives behind `packages/api/src/integrations/email.ts`. Workflow steps call a typed port. The adapter is the only module that imports the Resend SDK.

## Rules

- Every send goes through the port helper.
- Supply a deadline.
- Supply an idempotency key derived from the business event, not from the clock.

## Keep

1. Add the port and adapter under `integrations/`.
2. Call the port from a workflow step. Start that workflow from the action.
3. Record the provider message id with `ctx.runAction`.

## Cut

Delete the adapter, the port, and the call sites. Run the spec generator.
