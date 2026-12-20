# dstack specification v1

Principles govern evolution. Laws govern conformance. `VISION.md` explains why. This file names the laws a dstack app must keep.

An app conforms when the checks in `checks/` pass on that revision and the observable behavior below holds.

## 1. Layout

A generated app is a `packages/` monorepo.

| Path | Owns |
| --- | --- |
| `packages/api/src/core/` | Action runner, transactional audit and record-change logs, spec projector |
| `packages/api/src/actions/` | Business reads and writes. Single declarative source of truth |
| `packages/api/src/workflows/` | Durable multi-step flows and scheduled cron |
| `packages/api/src/surfaces/` | Thin protocol adapters: `http`, `mcp`, `chat`, `webhooks` |
| `packages/api/src/integrations/` | External SDKs behind typed ports |
| `packages/api/src/generated/` | `openapi.json`, `mcp-tools.json`, `events.json`, `reference.md`, `llms.txt` |
| `packages/web/` | React UI, present only when `--web` is not `none` |

`generated/` is never hand-edited. CI fails on drift.

## 2. Actions are the source of truth

Every business capability is one action module under `actions/`.

An action declares:

- a stable name (`invoices.approve`)
- `kind`: `read` or `write`
- input and output schemas
- auth: `public` or `session`
- the events it may emit
- a handler

Surfaces, MCP tools, OpenAPI operations, the reference, and `llms.txt` are projections of that list. Adding a capability means adding an action. Adding a surface means calling the action runner.

Law: two surfaces that invoke the same action with the same input and actor produce equivalent results.

## 3. Action runner, audit, and change log

The runner is the only entry to an action handler.

On every call it:

1. Validates input at the boundary.
2. Enforces auth.
3. For writes, requires an idempotency key and returns the stored result on replay.
4. Runs writes in one Postgres transaction.
5. Inserts one `audit_log` row for the call.
6. Inserts one `record_changes` row for each recorded insert, update, or delete.

### `audit_log`

| Column | Meaning |
| --- | --- |
| `id` | UUID |
| `at` | timestamptz |
| `actor_id` | Session user id, or null for public reads |
| `action` | Action name |
| `kind` | `read` or `write` |
| `input` | JSON |
| `result` | JSON result union |
| `idempotency_key` | Required for writes |
| `request_id` | Caller correlation id |

### `record_changes`

| Column | Meaning |
| --- | --- |
| `id` | UUID |
| `at` | timestamptz |
| `audit_id` | Parent audit row |
| `table_name` | Table that changed |
| `record_id` | Primary key as text |
| `op` | `insert`, `update`, or `delete` |
| `before` | JSON or null |
| `after` | JSON or null |

### `idempotency_keys`

Writes store `(key, action, response)` in the same transaction as the business write. A second call with the same key returns the stored response and does not repeat the write.

Audit rows and change rows commit or roll back with the business write.

## 4. Import graph

Allowed direction:

```
surfaces -> actions -> integrations
surfaces -> core
actions -> core
workflows -> actions
workflows -> core
core -> db
```

Forbidden:

- `actions` importing `surfaces`
- `integrations` importing `actions` or `surfaces`
- any folder other than `integrations/` importing a raw external SDK (`stripe`, `resend`, model SDKs)
- `packages/web` importing `packages/api/src` internals other than the generated client

`checks/dependency-cruiser.mjs` enforces the graph.

## 5. Integrations

An integration is a typed port plus one adapter.

Every outbound call goes through the port helper and supplies:

- a deadline (milliseconds). The helper aborts when the deadline expires.
- an idempotency key. Retries reuse the same key.

The adapter is the only module that imports the vendor SDK. Handlers depend on the port.

## 6. Durable workflows

Workflows live in `workflows/`. Steps that touch the outside world are idempotent. Workflow code does not read the clock or random source except through a recorded step.

### classic (DBOS)

- `DBOS.setConfig` sets an explicit `applicationVersion`. The version is a constant in source, not a timestamp.
- A breaking change to step order or step identity uses `DBOS.patch("stable-name")` and keeps the previous path for in-flight workflows.
- After every older workflow has finished, deprecate the patch with `DBOS.deprecatePatch`, then remove it.
- `checks/scripts/check-dbos-patch.ts` fails when a classic workflow file lacks `applicationVersion` or a `DBOS.patch(` call.

### effect (Effect Workflow)

- Each workflow has a stable tag and an `idempotencyKey` derived from the payload.
- Side effects run in named `Activity` values. Replay returns the recorded exit.
- Timers use `DurableClock`. External decisions use `DurableDeferred`.
- The engine is Postgres-backed. The in-memory engine is for tests only.

## 7. Surfaces

Surfaces parse the protocol, call the runner, and encode the result.

- `http` exposes `POST /actions/:name`, `GET /openapi.json`, and Scalar `/docs` with `hideClientButton: true`.
- `mcp` exposes the projected tool list and `tools/call`.
- `chat` accepts a message and may only invoke actions.
- `webhooks` verifies the sender, then invokes an action with an idempotency key derived from the delivery id.

No surface contains a business rule.

## 8. Auth

`better-auth` owns sessions. Session actions read the actor from the session. Public actions may run without one.

The starter mounts auth at `/api/auth`. Tests may pass `x-dstack-actor` only when `DSTACK_TEST_AUTH=1`.

## 9. Web

`packages/web` is standard React.

- `--web tanstack`: TanStack Start 1.0 for private workspace apps.
- `--web next`: Next.js for public or SEO apps.
- UI components come from `shadcn/create` conventions.
- `@ui-sdk/react` registers WebMCP tools in the browser.
- TanStack Query calls the generated HTTP client.

The web package does not import backend internals and does not change when `--backend` changes.

## 10. Quality pipeline

Six layers, cheapest first:

1. Structure (`check-structure`)
2. Static analysis (types, Oxlint, dependency-cruiser, knip, Effect diagnostics when applicable)
3. Determinism (`check-determinism`, `check-dbos-patch`)
4. Migrations (`check-migrations`)
5. Contracts (`check-contracts` regenerates `generated/` and diffs)
6. Tests (unit and contract on `quality:fast`; Postgres, crash/deploy, and E2E on `quality:full`)

| Gate | Budget | Where |
| --- | --- | --- |
| `quality:fast` | under 9 seconds | pre-push and CI |
| `quality:full` | under 2 minutes median | pull request CI |

Required checks match between the fast job names and branch protection. `cancel-in-progress` is on. Each job has a timeout.

## 11. Runtime

- `--runtime bun`: `Bun.serve` or `BunHttpServer`. Scripts use `bun check`, `bun lint`, `bun fmt`, `bun test`.
- `--runtime node`: `node:http` or `NodeHttpServer`. Scripts use `pnpm`, `tsrs`, `oxlint`, `oxfmt`, `vitest`.

Both runtimes read `DATABASE_URL`.

## 12. Conformance

A revision conforms when:

- `quality:fast` passes
- `generated/` matches a fresh projection
- the import graph holds
- writes are audited in the same transaction
- outbound ports carry deadlines and idempotency keys
- classic workflows pin `applicationVersion` and keep `DBOS.patch` readiness

A missing check is `not-checked`, not a pass.
