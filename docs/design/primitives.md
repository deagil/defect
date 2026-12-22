# Design note: thin primitives

Status: implemented in #30 and #4. This is a record from when dstack had two backends. The classic one is now on the `classic` branch. Written from `invoices.approve`, `invoices.markPaid`, `integrations/payments.ts` and the invoice payout workflow, on classic (`examples/minimal`) and Effect (`examples/effect`).

The aim, from Dune: make the easy path the only legal path, so an agent with little context writes correct code by default. The primitives stay thin. Handler bodies remain plain Drizzle + Zod on classic and plain Effect on Effect. There is no query or control-flow DSL.

## What repeats today

| #   | Repeated code                                                                             | Where                             | Why it matters                                                                                                                                                                                               |
| --- | ----------------------------------------------------------------------------------------- | --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | `if (!ctx.actorId) return err("unauthenticated", …)` at the top of every session action   | both backends                     | The runner already refuses a session action without an actor (`runner.ts`, before the handler runs). The line is dead code that every agent copies.                                                          |
| 2   | Lock a row, then `not_found` if missing, then `conflict` if its status is wrong           | `invoices.approve` (both)         | Three lines with two hand-written messages per action. `markPaid` does the same thing a different way (conditional update, then `rows.length === 0`).                                                        |
| 3   | `"approved" as const` in the returned object                                              | both                              | Needed only because the output literal type is not inferred from the schema.                                                                                                                                 |
| 4   | `Effect.fn("invoices.approve")(function* …)`                                              | Effect                            | Repeats the action's `name`, which `defineAction` already has.                                                                                                                                               |
| 5   | Building the idempotency key by hand, then passing it to `callPort` and again as a header | `integrations/payments.ts` (both) | Nothing ties the key to the input, and nothing stops a random key.                                                                                                                                           |
| 6   | Reading `process.env.PAYMENTS_URL` inside every call                                      | `integrations/payments.ts` (both) | Configuration belongs to the integration, read once.                                                                                                                                                         |
| 7   | Different workflow shapes                                                                 | workflows (both)                  | Classic declares `permissions` on the workflow; Effect declares them on each `actionStep`. Classic names the workflow `invoice-payout`; Effect uses the tag `InvoicePayout` and a separate `idempotencyKey`. |

## Proposals

### `defineIntegration` (#30)

```ts
export const payments = defineIntegration("payments", {
  charge: {
    deadline: 5_000, // classic: ms, Effect: Duration.Input
    key: (invoice: { invoiceId: string; amountCents: number }) => `invoice:${invoice.invoiceId}:charge`,
    run: async (invoice, { signal, idempotencyKey }) => {
      /* fetch … */
    },
  },
});
// classic: await payments.charge(invoice)      Effect: yield* payments.charge(invoice)
```

- `deadline` and `key` are required by the type, so a method without them does not compile.
- `key` is a function of the input, so the key comes from the business record by construction (fixes 5).
- `run` receives the derived key for the vendor header, so it is written once.
- Each call goes through `callPort`, named `<integration>.<method>`.
- Configuration such as a base URL stays a module constant read once (fixes 6). No new config system.

### `defineAction` (#4)

- For `auth: "session"`, type `ctx.actorId` as `string` (fixes 1).
- Two helpers that return the standard errors with consistent messages: `notFound("Invoice", id)` and `conflict(message)`. No helper hides the `.for("update")` lock, because the lock is what an agent must think about (narrows 2).
- Effect: `defineAction` accepts the generator function directly and wraps it in `Effect.fn(name)` itself (fixes 4).
- Literal outputs (3) are left alone. Inferring them would need a cast in core, and `as const` is harmless.

### `defineWorkflow` (#4)

One shape on both backends:

```ts
defineWorkflow({
  name: "invoice-payout",                 // the stable name, on both backends
  input: …,                               // Zod on classic, Schema on Effect
  key: (input) => input.invoiceId,        // the run's identity; the same key never starts twice
  permissions: ["invoices.mark-paid"],    // granted to the actions this workflow runs
  schedule: { cron, input },              // optional
  handler: …,
});
```

- Permissions are declared once, on the workflow, on both backends (fixes 7).
- Effect builds its `Workflow.make` from this, using `name` as the tag and `key` as the idempotency key.
- Classic uses `key` for the run id that `ctx.startWorkflow` now takes as a separate argument.
- Saved histories must keep replaying. Any rename of a running workflow goes through the existing rules in SPEC section 6.

## As built (#4)

Three details differ from the proposal above:

- `schedule.input` is a function of the time the run was due. Effect needs the day in the payload to give each daily run its own key, and classic can use the same form.
- `key` may be left out by a workflow that only runs on a schedule. Its runs are then identified by their input.
- An Effect handler that yields nothing may return an Effect instead of being a generator, because the lint rule `require-yield` rejects an empty generator.

The Effect workflows were renamed from `InvoicePayout` and `Maintenance` to `invoice-payout` and `maintenance`, and their saved histories were renamed with them. Nothing had been deployed, so no run was in progress under the old tags.

## Out of scope

- Hiding transactions, audit or idempotency. They stay in the runner and are visible in SPEC section 3.
- A query builder or a step DSL.
- Lint bans that force these primitives. That is #5, after #30.
