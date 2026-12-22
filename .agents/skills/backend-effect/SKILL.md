---
name: backend-effect
description: Work on the Effect dstack backend: Effect 4.2 HTTP, Workflow, SQL, Schema, and effect-tsgo.
---

# Effect backend

Use this skill when `--backend effect` is selected.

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

- Write the handler as a generator function: `handler: function* (ctx, input) { … }`. `defineAction` wraps it in `Effect.fn` with the action's name. A handler that yields nothing may return an Effect instead.
- Yield `notFound("Invoice", id)`, `conflict(message)` or `failure(code, message)` for an expected failure, which also rolls back.
- In a session action `ctx.actorId` is a string. Do not check it again.
- `ctx.db` methods are Effects. One that is not yielded does nothing.

## Workflow rules

- `defineWorkflow({ name, input, key, permissions, schedule, handler })`, the same shape as classic (SPEC section 6). The handler is a generator function of the input.
- Each side effect in `step({ name, success, failure?, execute })`. Data changes through `actionStep({ name, input, success? })`, never a direct write. It runs with the workflow's `permissions` and returns the action's result; pass `success` to type it.
- Deal with every way a step can fail, or the workflow does not compile. `StepGaveUp` means the retries ran out and the work may have happened anyway, so do not treat it as "nothing happened". `ActionRefused` means the action said no. Errors you list in `failure` are answers, and are not retried. Use `Effect.orDie` only where ending the run is right, not to silence the compiler.
- After a step that moves money, think about what happens if the next one is refused. `examples/effect` refunds a charge when its invoice was cancelled in the meantime.
- Calling a step or action in a loop is fine: the second use of a name is recorded as `name#2`. The order must depend only on the workflow's input and earlier steps.
- In an integration, `run` returns an Effect. Wrap each request in `attempt((signal) => …)`. Declare an answer callers must act on as a `Schema.TaggedError`, and never as a rejected promise, which would be retried.
- In a history, a step that failed has `failure` in place of `output`, such as `{ "_tag": "CardDeclined", "reason": "…" }`. Save one history for each path.
- `DurableClock` for timers, and `schedule` for cron
- Start a workflow from an action with `yield* ctx.startWorkflow(workflow, input)`. It only starts if the action commits.
- Add a new workflow to the `workflows` list in `workflows/index.ts`.

## Changing a deployed workflow

Steps are matched by name. Renaming, removing or reordering a step that runs in progress have already done is unsafe, and the replay check fails on it. Instead:

1. Copy the workflow under a new name, such as `invoice-payout-v2`, and change the copy.
2. Point `ctx.startWorkflow` at the new one. Keep the old one registered.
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
