# dstack

dstack takes the thought out of starting a backend. One command makes a TypeScript app with sign-in, roles, logs, workflows and a typed API already done, on plain Postgres, in a shape coding agents can change safely. Agents take the shortest path; the repository makes that path the correct one. Business reads and writes live in `actions/`. HTTP, MCP, OpenAPI, and the web client are projections of that list. Every app runs anywhere `DATABASE_URL` points at Postgres. Auth, audit, change logs, idempotency keys, and durable workflow state live in that database. No host, queue, or object store is required to boot the API.

`VISION.md` says why. `docs/SPEC.md` names the laws a conforming app must keep. `AGENTS.md` is the operating manual.

## Quick start

The CLI package in `cli/` is private. Build it from this repository:

```sh
pnpm install
pnpm --filter dstack build
pnpm dstack new --name my-app --web tanstack --runtime bun
```

`pnpm build` is the same as `pnpm --filter dstack build`. The CLI also accepts `--dir DIR` (default: the app name). Omit a switch on a TTY to be prompted.

| Switch      | Values                           | Default    |
| ----------- | -------------------------------- | ---------- |
| `--web`     | `tanstack` \| `next` \| `none`   | `tanstack` |
| `--runtime` | `bun` \| `node`                  | `bun`      |
| `--with`    | features to add, comma-separated |            |
| `--without` | features to leave out            |            |

Add `--multi-tenant` for an app that serves many organisations from one database: every table gets an `org_id`, `ctx.db` filters by it, and organisations have their own members, invitations and roles. Without it, the app has none of this.

The runtime and `--multi-tenant` are fixed once the app exists. The rest are features, which `dstack add` and `dstack remove` change later, from inside the app:

```sh
pnpm dstack features --dir my-app        # mcp and docs are on by default; web follows --web
pnpm dstack remove mcp --dir my-app
pnpm dstack add web --web next --dir my-app
```

The server is written with [Effect](https://effect.website). The Effect modules it uses for HTTP, SQL, and workflows are still marked unstable, so their versions are pinned. An earlier backend on Hono, Zod and DBOS is kept on the `classic` branch and gets no new work.

Then start Postgres, check `DATABASE_URL` in `.env`, and run the app. The CLI writes `.env` with a generated `BETTER_AUTH_SECRET`.

```sh
cd my-app
bun install          # pnpm install when --runtime node
bun run dev          # pnpm run dev when --runtime node
```

The API listens on [http://localhost:3000](http://localhost:3000). The reference is at `/docs`. When `--web` is not `none`, run `bun run dev:web` (or `pnpm dev:web`) in a second terminal; the web app is on port 3001 and proxies `/actions` and `/api/auth` to the API.

A generated app also gets `docs/SPEC.md`, `AGENTS.md`, `checks/`, and the skills for the server (and `frontend-web` when there is a web package).

## Generated app layout

A generated app is a monorepo with its deployables in `apps/`. Each folder has one job so the shortest edit is also the legal one.

| Path                            | Why it exists                                                                                          |
| ------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `apps/server/src/actions/`      | Single source of truth for business reads and writes. Each module is one `defineAction`.               |
| `apps/server/src/core/`         | Action runner, transactional action and change logs, and the spec projector.                           |
| `apps/server/src/workflows/`    | Durable multi-step flows and scheduled cron. Steps may run again after a crash, so each is idempotent. |
| `apps/server/src/surfaces/`     | Thin protocol adapters: HTTP, MCP, chat, webhooks. Surfaces parse, call the runner, and encode.        |
| `apps/server/src/integrations/` | The only place a vendor SDK or `fetch` may be imported. Every outbound call has a deadline and a key.  |
| `apps/server/src/generated/`    | `openapi.json`, `mcp-tools.json`, `events.json`, `reference.md`, `llms.txt`, and the typed client.     |
| `apps/web/`                     | React UI, present only when `--web` is not `none`. Uses the generated client and TanStack Query.       |

`generated/` is never hand-edited. After changing an action, run `spec:generate`. CI fails on drift.

Allowed imports:

```
surfaces  -> actions -> workflows -> integrations
surfaces, actions, workflows, integrations -> core -> db
actions -> db (schema only)
```

Vendor calls belong in a workflow step. A write action holds a database transaction open, and a remote call cannot be rolled back.

## The server

|                   |                                                                               |
| ----------------- | ----------------------------------------------------------------------------- |
| HTTP              | Effect 4.2 HTTP (`BunHttpServer` or `NodeHttpServer`)                         |
| Validation        | Effect Schema                                                                 |
| Database          | Drizzle `effect-postgres` and `@effect/sql-pg`                                |
| Auth              | better-auth                                                                   |
| Durable workflows | Effect Workflow, with its state in Postgres. Servers share the work over HTTP |
| Expected failure  | yield `failure(...)`, `notFound`, `conflict`                                  |
| Handler           | a generator function, wrapped in `Effect.fn`                                  |

`examples/effect` is an invoice app where approving an invoice starts a durable payout.

## Quality gates and CI

`checks/scripts/quality.ts` is the gate. Hooks, CI, and people all run that file.

| Gate           | What it runs                                                                                                                                                  | Budget                                   |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| `quality:fast` | format, structure, determinism, migrations, contracts, imports, unused code, lint, types, unit tests, saved workflow histories, Effect diagnostics, web types | under 9 seconds; pre-push; no database   |
| `quality:full` | everything in `quality:fast`, then integration tests against real Postgres and the web build                                                                  | under 2 minutes median on a pull request |

Generated apps gate the `required` CI job on `quality:fast` and `quality:full`. This repository gates `required` on `repository`, `example`, and `generated-app`. A skipped required check is a failure.

Corrections belong in the highest layer that can hold them. Layers 1–6 fail on their own. Layer 7 is prose. The full table is in [`VISION.md`](VISION.md#seven-determinism-layers).

| Layer              | What dstack puts there                                                                                |
| ------------------ | ----------------------------------------------------------------------------------------------------- |
| 1. Codebase shape  | One folder per job. Illegal imports fail.                                                             |
| 2. Static analysis | Strict types, typed Oxlint, dependency-cruiser, knip, Effect diagnostics.                             |
| 3. Testing         | Behavior, contracts, and structure. Generated artifacts are compared to a fresh projection.           |
| 4. Formal methods  | Not used yet.                                                                                         |
| 5. Runtime         | Boundary validation, permissions, transactional audit, deadlines, idempotency keys, durable recovery. |
| 6. Feedback loop   | `quality:fast` on pre-push and CI. `quality:full` against real Postgres.                              |
| 7. Agent judgment  | `AGENTS.md` and skills, only for decisions the layers above cannot make.                              |

## Repository map

| Path               | Role                                                                           |
| ------------------ | ------------------------------------------------------------------------------ |
| `VISION.md`        | Why the stack exists, including the seven determinism layers                   |
| `docs/SPEC.md`     | Architectural laws a conforming app must keep                                  |
| `AGENTS.md`        | Operating manual for coding agents                                             |
| `.agents/skills/`  | Task skills: `dstack-core`, `fast-ci-checks`, `backend-effect`, `frontend-web` |
| `backends/effect/` | The server every app starts from                                               |
| `checks/`          | Determinism and CI guardrails copied into every generated app                  |
| `cli/`             | `dstack new`, `dstack add`, `dstack remove`, `dstack features`                 |
| `examples/effect/` | An invoice app where approving an invoice starts a durable payout              |
| `plugins/`         | Keep-or-cut recipes for billing, email, AI chat, and docs                      |

`plugins/` is documentation today. Each recipe says what to keep, what to cut, and which folder the adapter belongs in.

## Running the examples and repo checks

From the repository root:

```sh
pnpm install
pnpm format
pnpm format:check
pnpm check:sync
pnpm lint
pnpm --filter dstack typecheck
pnpm --filter dstack build
```

Some files are copied from one source: most of `examples/effect` comes from `backends/effect`, `checks/`, the docs and the skills. The example is single-tenant: `pnpm sync` keeps the single-tenant lines of the backend, which is written multi-tenant (`cli/src/tenancy.ts` explains the markers). Change the source, then run `pnpm sync`, and `pnpm generate` after changing an action in the backend. `pnpm check:sync` fails if a copy differs.

The example is a workspace package. After `pnpm install` at the root:

```sh
export DATABASE_URL=postgres://dstack:dstack@127.0.0.1:5432/dstack
(cd examples/effect && pnpm quality:fast)
(cd examples/effect && pnpm quality:full)
```

`quality:full` needs Postgres. Tests create and drop their own databases, so the user in `DATABASE_URL` must be allowed to create them.

To test what a person gets from the CLI:

```sh
pnpm --filter dstack build
pnpm smoke --web none --runtime node
```

`pnpm smoke` makes an app, installs it, and runs `quality:full`. It needs `DATABASE_URL` and a built CLI.

Root `package.json` scripts: `dstack`, `build`, `lint`, `sync`, `check:sync`, `smoke`, `prepare`, `format`, `format:check`. Pre-push runs `format:check`, `check:sync`, `lint`, CLI typecheck, and `quality:fast` in the example.

## Roadmap

Work is tracked on [GitHub Milestones](https://github.com/deagil/stack/milestones) and [Issues](https://github.com/deagil/stack/issues).

| Milestone                                                                 | Focus                                                                                           |
| ------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| [M1 Core SDK + Runtime](https://github.com/deagil/stack/milestone/1)      | Done: actions, logs, roles, organisations, workflows, passkeys, MCP sign-in, tracing            |
| [M2 Actions on plain Effect](https://github.com/deagil/stack/milestone/2) | Services and declared errors in actions, REST routes, the server's own parts as Effect services |
| [M3 Batteries included](https://github.com/deagil/stack/milestone/3)      | Email, account screens, file storage, rate limiting, more ways to sign in                       |
| [M4 First real project](https://github.com/deagil/stack/milestone/4)      | Build something real, deploy it, and `dstack update` for apps already made                      |
| [M5 More features](https://github.com/deagil/stack/milestone/5)           | Billing, AI chat, events, live updates, MCP for large results and long work                     |
| [M6 Later](https://github.com/deagil/stack/milestone/6)                   | Deeper verification, and publishing                                                             |
