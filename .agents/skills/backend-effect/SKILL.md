---
name: backend-effect
description: Work on the Defect server: Effect 4.2 HTTP, Workflow, SQL, Schema, and effect-tsgo.
---

# Effect backend

Use this skill when you change `apps/server/`.

## Stack

- `effect` 4.2
- `effect/http` for the server
- `effect/workflow` for durable flows
- `effect/sql` and `@effect/sql-pg` for Postgres
- `effect/Schema` for action schemas
- `drizzle-orm/effect-postgres`
- `better-auth` mounted with `HttpEffect.fromWebHandler`
- `AuthSession` middleware for session actions

## Required checks

- `effect-tsgo` diagnostics run in `quality:fast`. `tsc` and `bun check` miss an Effect that is never run.
- `unstableApiUsage` stays on. `tsconfig.json` lists the unstable modules this backend uses on purpose.

## Handlers

- Write the handler as a generator function: `handler: function* (input) { … }`. `defineAction` wraps it in `Effect.fn` with the action's name. A handler that yields nothing may return an Effect instead.
- Get everything but the input by yielding it: `const db = yield* Db` in a write, `yield* ReadDb` in a read, `yield* CurrentActor` in a session action (`core/context.ts`). `emit(…)` and `startWorkflow(…)` must be yielded too.
- For an expected failure, yield an error the action lists in `errors`: `notFound("Invoice", id)`, `new Conflict({ message })`, or a `Schema.TaggedError` of the app's own if the caller should be able to tell it apart. It also rolls back. Do not reach for `Effect.orDie` when the compiler says an error is missing: add it to `errors`, or handle it.
- `CurrentActor` always has an id. Do not check it again.
- Put logic that several actions share in a service in `services/`, as `examples/effect` does with `Invoices`.
- `Db` methods are Effects. One that is not yielded does nothing.

## Workflow rules

- `defineWorkflow({ name, input, key, permissions, schedule, handler })` (SPEC section 6). The handler is a generator function of the input.
- Each side effect in `step({ name, success, failure?, execute })`. Data changes through `actionStep({ name, input, success? })`, never a direct write. It runs with the workflow's `permissions` and returns the action's result; pass `success` to type it.
- Deal with every way a step can fail, or the workflow does not compile. `StepGaveUp` means the retries ran out and the work may have happened anyway, so do not treat it as "nothing happened". `ActionRefused` means the action said no. Errors you list in `failure` are answers, and are not retried. Use `Effect.orDie` only where ending the run is right, not to silence the compiler.
- After a step that moves money, think about what happens if the next one is refused. `examples/effect` refunds a charge when its invoice was cancelled in the meantime.
- Calling a step or action in a loop is fine: the second use of a name is recorded as `name#2`. The order must depend only on the workflow's input and earlier steps. Steps that run in parallel need a name each, such as `charge:${invoiceId}`, or `step` on an `actionStep`. The run stops if they share one.
- In a history, a step that failed has `failure` in place of `output`, such as `{ "_tag": "CardDeclined", "reason": "…" }`. Save one history for each path.
- `DurableClock` for timers, and `schedule` for cron
- Start a workflow from an action with `yield* startWorkflow(workflow, input)`. It only starts if the action commits.
- Add a new workflow to the `workflows` list in `workflows/index.ts`.

## Integrations

- One file per vendor: `export const Payments = defineIntegration("payments", settings, { charge: method({ deadline, key, run }) })` (SPEC section 5). Then add `Payments.layer` to `IntegrationsLive` in `integrations/index.ts`. Copy `examples/effect`'s `integrations/payments.ts`.
- `settings` is a `Config`, such as `Config.all({ url: Config.URL("PAYMENTS_URL") })`. `run` gets the values in its second argument, with the key. Never read `process.env`. The server does not start without a setting unless it has a `Config.withDefault`.
- Make requests with `HttpClient` from `effect/http`. Pass each reply through `HttpClientResponse.filterStatusOk` and `schemaBodyJson(…)`. A wrong status or shape is then a fault, and the step retries it. Use `attempt((signal) => …)` only for a vendor's SDK.
- Check for a status that is an answer before `filterStatusOk`, and fail with a `Schema.TaggedError` of your own, such as `CardDeclined`.
- Do not add retries to an integration. The workflow step has them.
- In tests, provide `Payments.fake({ charge: (invoice, { idempotencyKey }) => Effect.succeed({ id: "ch_1" }) })` in place of `IntegrationsLive`. Deadlines and keys still apply. For the integration's own test, provide `Payments.layer` with an `HttpClient.make(…)` that answers without a network. `examples/effect` has both.

## Email

- With the `email` feature, send from an action with `yield* queueEmail(id, { to, ...template })` (SPEC section 8). Build `id` from the business record, and put no secret in it. Never call `Email.send` from an action.
- Write the words as a function in `emails/templates.ts` that calls `render`, which escapes them. Links start with `(yield* Outbox).site`. Put a secret after the `#`.
- In a test, `linkFor(address, subject)` from `tests/support/email-provider.ts` waits for the email.

## Changing a deployed workflow

Steps are matched by name. Renaming, removing or reordering a step that runs in progress have already done is unsafe, and the replay check fails on it. Instead:

1. Copy the workflow under a new name, such as `invoice-payout-v2`, and change the copy.
2. Point `startWorkflow` at the new one. Keep the old one registered.
3. Save a history for the new one in `workflows/histories/`.
4. Remove the old workflow and its history once no run of it is in progress.

## Running more than one server

- Each server needs `CLUSTER_HOST` set to an address the others can reach, `CLUSTER_PORT` open to them only, and the same `CLUSTER_SECRET` (at least 32 characters). A server will not start with a non-local `CLUSTER_HOST` and no secret.
- Requests without the secret are refused. The traffic is not encrypted, so keep it on a private network or an encrypted one such as WireGuard.
- SIGTERM hands work over at once. A crash hands it over within about 10 seconds.
- `examples/effect` has the crash, lost-response and rolling-deploy tests to copy.

## Runtime

- bun: `BunHttpServer`
- node: `NodeHttpServer`
