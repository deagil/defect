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

1. Set `applicationVersion` in `DBOS.setConfig` from a source constant.
2. Put side effects in `DBOS.runStep` (or the equivalent step API).
3. Before changing step order or replacing a step, wrap the change in `DBOS.patch("stable-name")` and keep the old path.
4. After old workflows finish, call `DBOS.deprecatePatch`, then remove the patch.
5. Run `check-dbos-patch` as part of `quality:fast`.

## Runtime

- bun: `Bun.serve({ fetch: app.fetch })`
- node: `@hono/node-server` on `node:http`

Both read `DATABASE_URL`.
