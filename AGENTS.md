# Agent operating manual

This file is the operating manual for coding agents in a dstack repository or a generated dstack app. Read `VISION.md` for intent and `SPEC.md` for laws. When this file and a check disagree, the check wins.

## Before you edit

1. Read `SPEC.md` sections for the folder you will touch.
2. Run `quality:fast` and keep the output. That is the baseline.
3. Change the action, then the projection, then the surface. Do not start at the surface.

## Where code goes

- New business capability: `packages/api/src/actions/<name>.ts`, then export it from `actions/index.ts`, then run the spec generator.
- New outbound vendor: port and adapter in `packages/api/src/integrations/`. Deadlines and idempotency keys are mandatory.
- New protocol: `packages/api/src/surfaces/`. Call the action runner. Put no business rule there.
- Durable multi-step work: `packages/api/src/workflows/`.
- UI: `packages/web/`. Use the generated HTTP client and TanStack Query.

Do not hand-edit `packages/api/src/generated/`.

## Commands

From the app root:

```sh
# bun runtime
bun run quality:fast
bun run spec:generate
bun test

# node runtime
pnpm quality:fast
pnpm spec:generate
pnpm test
```

`quality:fast` must stay under 9 seconds. If a new check cannot fit, put it on `quality:full`.

## Hard rules

- Writes need an idempotency key. The runner stores the result.
- Audit and record-change rows commit in the same transaction as the write.
- External SDKs are imported only under `integrations/`.
- Classic workflows set `applicationVersion` and use `DBOS.patch()` before a breaking step change.
- Effect workflows use named activities and a payload idempotency key.
- Do not skip hooks with `--no-verify`.
- Do not weaken a check to make a change pass. Fix the change.

## Done

A change is done when `quality:fast` passes, `generated/` matches the action list, and the behavior the user can observe matches the request. Report the commands you ran and the result.
