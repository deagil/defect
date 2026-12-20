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

- Return an Effect. Yield `failure(code, message)` for an expected failure, which also rolls back.
- `ctx.db` methods are Effects. One that is not yielded does nothing.

## Workflow rules

- Stable workflow tag, and an `idempotencyKey` from the payload
- Each side effect in `step({ name, success, execute })`. Data changes through `actionStep({ name, input, permissions, success? })`, never a direct write. It returns the action's result; pass `success` to type it.
- `DurableClock` for timers, and `ClusterCron` for schedules
- Start a workflow from an action with `yield* ctx.startWorkflow(Workflow, payload)`. It only starts if the action commits.
- Register a new workflow in `workflows/index.ts` (`workflows`, `WorkflowsLive`, and `SchedulesLive` for a cron).

## Changing a deployed workflow

Steps are matched by name. Renaming, removing or reordering a step that runs in progress have already done is unsafe, and the replay check fails on it. Instead:

1. Copy the workflow under a new name, such as `InvoicePayoutV2`, and change the copy.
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
