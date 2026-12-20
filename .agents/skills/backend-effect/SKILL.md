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

- `effect-tsgo` diagnostics are a required check
- `unstableApiUsage` stays on. Allow only the Effect platform modules the app actually uses: `effect/http`, `effect/sql`, `effect/workflow`

## Workflow rules

- Stable workflow tag
- `idempotencyKey` from the payload
- Side effects in named `Activity` values
- `DurableClock` for timers
- Postgres engine outside tests

## Runtime

- bun: `BunHttpServer`
- node: `NodeHttpServer`
