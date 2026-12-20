# dstack

Living spec, guardrails, dual-backend starter, and `dstack new` CLI for agent-first application development.

dstack apps run anywhere `DATABASE_URL` points at Postgres. Business capabilities live in `actions/`. Surfaces, OpenAPI, MCP, and the web client are projections of that list.

## Create an app

```sh
pnpm install
pnpm --filter dstack build
pnpm dstack new --name my-app --backend classic --web tanstack --runtime bun
```

Switches:

- `--backend classic | effect` (default `classic`)
- `--web tanstack | next | none` (default `tanstack`)
- `--runtime bun | node` (default `bun`)

Omit a switch to be prompted.

## Repository

| Path | Role |
| --- | --- |
| `VISION.md` | Why the stack exists |
| `SPEC.md` | Architectural laws |
| `AGENTS.md` | Operating manual for coding agents |
| `.agents/skills/` | Task skills |
| `checks/` | Determinism and CI guardrails |
| `backends/classic/` | Hono, Zod, Drizzle, better-auth, DBOS |
| `backends/effect/` | Effect 4.2 HTTP, Workflow, SQL, Schema |
| `plugins/` | Keep-or-cut recipes |
| `cli/` | `dstack new` |
| `examples/minimal/` | Runnable classic example with `invoices.approve` |

## Verify the example

```sh
cd examples/minimal
pnpm install
pnpm quality:fast
```

Postgres is required for the example tests. Set `DATABASE_URL`.
