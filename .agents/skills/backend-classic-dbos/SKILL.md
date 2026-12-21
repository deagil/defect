---
name: backend-classic-dbos
description: Work on the classic dstack backend: Hono, Zod, Drizzle, better-auth, and DBOS durable workflows.
---

# Classic backend and DBOS

Use this skill when `--backend classic` is selected.

## Stack

- Hono for HTTP
- Zod for action schemas
- Drizzle ORM via `drizzle-orm/node-postgres`
- `better-auth` for sessions
- DBOS for durable workflows and cron
- Result unions for expected failures

## Workflow rules

1. Define it with `defineWorkflow` (SPEC section 6) and add it to `workflows/index.ts`. Build its `key` from the record, so a run can only start once.
2. Start it from an action with `ctx.startWorkflow(workflow, input)`.
3. Put each side effect in `ctx.step`. Change data with `ctx.runAction`, and list the permissions it needs in the workflow's `permissions`.
4. Save its steps in `workflows/histories/<workflow>.1.json`: the input, and each step's name and output in order. `ctx.runAction("x")` is recorded as `action:x`, `ctx.patch("y")` as `DBOS.patch-y`, and `ctx.sleep` as `DBOS.sleep`.
5. To change a workflow that has been deployed, put the change behind `ctx.patch("stable-name")`, keep the old path, and add a new history. Keep the old one.
6. Leave `APPLICATION_VERSION` alone.

<!-- dstack:multi-tenant -->

`ctx.orgIds()` is recorded as `org-ids`, with the list of ids as its output. A scheduled workflow acts for no organisation until it passes one: `ctx.runAction(name, input, { orgId })`.

<!-- dstack:end multi-tenant -->

`quality:fast` replays every history. If it fails, a run in progress would break on deploy.

See `examples/minimal` in the dstack repository for an approval that starts a payout, tested against crashes, lost responses, and shutdown.

## Runtime

Bun uses `Bun.serve`, and Node uses `@hono/node-server`. DBOS declares support for Node only. The integration tests pass on both.
