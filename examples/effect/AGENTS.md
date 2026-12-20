# Agent operating manual

This file is the operating manual for coding agents in a dstack repository or a generated dstack app. Read `VISION.md` for intent and `SPEC.md` for laws. When this file and a check disagree, the check wins.

## Before you edit

1. Read `SPEC.md` sections for the folder you will touch.
2. Run `quality:fast` and keep the output. That is the baseline.
3. Change the action, then the projection, then the surface. Do not start at the surface.

## Where code goes

- New business capability: `packages/api/src/actions/<name>.ts` with `defineAction`, then add it to `actions/index.ts`, then run `spec:generate`.
- New outbound vendor: `packages/api/src/integrations/<vendor>.ts`, through `callPort`. Call it from a workflow step, never from an action.
- Durable or multi-step work: `packages/api/src/workflows/`, then add it to `workflows/index.ts` and save a history.
- New webhook: an entry in `packages/api/src/surfaces/webhook-sources.ts`.
- New protocol: `packages/api/src/surfaces/`. Call the action runner. Put no business rule there.
- New table: `packages/api/src/db/schema.ts` and the next numbered file in `db/migrations/`. A test compares the two.
- UI: `packages/web/`. Use the generated client and TanStack Query.

Do not hand-edit `packages/api/src/generated/`. Do not edit a migration that has been applied.

## Commands

From the app root:

```sh
# bun runtime: use "bun run" in place of "pnpm"
pnpm quality:fast   # before every push, no database needed
pnpm quality:full   # adds integration tests, needs DATABASE_URL
pnpm spec:generate  # after changing an action
pnpm format         # oxfmt, or bun fmt on bun; the pre-commit hook runs it on staged files
```

`quality:fast` must stay under 9 seconds. If a new check cannot fit, put it on `quality:full`.

## Hard rules

- Write through `ctx.db`. It keeps the change log.
- Return `err(...)` (classic) or yield `failure(...)` (effect) for an expected failure. Everything written so far rolls back.
- Lock a row with `.for("update")` before checking a status that decides the outcome.
- Build idempotency keys from the business record. Never use a random value.
- Give every session action its own permission.
- Classic: put a change to completed workflow steps behind `ctx.patch()`, and keep every saved history passing.
- Do not add `oxlint-disable` without a reason on the line above.
- Do not skip hooks with `--no-verify`.
- Do not weaken a check to make a change pass. Fix the change.

## Done

A change is done when `quality:fast` passes, `generated/` matches the action list, and the behavior the user can observe matches the request. Report the commands you ran and the result.
