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

The classic backend is the default. The Effect backend is experimental: the Effect modules it needs are still marked unstable, and `SPEC.md` section 6 lists what it lacks.

## Repository

| Path                | Role                                                           |
| ------------------- | -------------------------------------------------------------- |
| `VISION.md`         | Why the stack exists                                           |
| `SPEC.md`           | Architectural laws                                             |
| `AGENTS.md`         | Operating manual for coding agents                             |
| `.agents/skills/`   | Task skills                                                    |
| `checks/`           | Determinism and CI guardrails                                  |
| `backends/classic/` | Hono, Zod, Drizzle, better-auth, DBOS                          |
| `backends/effect/`  | Effect 4.2 HTTP, Workflow, SQL, Schema                         |
| `plugins/`          | Keep-or-cut recipes                                            |
| `cli/`              | `dstack new`                                                   |
| `examples/minimal/` | Classic app where approving an invoice starts a durable payout |
| `examples/effect/`  | The same app on the Effect backend, with the same tests        |
| `scripts/`          | File sync and the generated-app test                           |

## Work on this repository

```sh
pnpm install
export DATABASE_URL=postgres://dstack:dstack@127.0.0.1:5432/dstack
pnpm lint && pnpm check:sync
(cd examples/minimal && pnpm quality:full)
(cd examples/effect && pnpm quality:full)
```

Tests create and drop their own databases, so the user in `DATABASE_URL` must be allowed to create them.

Some files are copied from one source: the parts both backends share come from `backends/classic`, most of `examples/minimal` comes from there and `checks/`, and `examples/effect` shares its invoice files and tests with `examples/minimal`. Change the source, then run `pnpm sync`. CI fails if a copy differs.

To test what a person gets from the CLI, run `pnpm --filter dstack build`, then `pnpm smoke --backend classic --web none --runtime node`. It makes an app, installs it, and runs its full gate.
