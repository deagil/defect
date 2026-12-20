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
- Side effects in named `Activity` values
- `DurableClock` for timers, and `ClusterCron` for schedules

## Known gaps

- The engine is single-process. Run one instance.
- Actions cannot start a workflow in their own transaction.
- Saved histories are not replayed, so there is no check that a workflow change is safe for runs in progress.

## Runtime

- bun: `BunHttpServer`
- node: `NodeHttpServer`
