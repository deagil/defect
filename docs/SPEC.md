# dstack specification v1

Principles govern evolution. Laws govern conformance. In the dstack repository, `VISION.md` explains why. This file names the laws a dstack app must keep.

An app conforms when the checks in `checks/` pass on that revision and the observable behavior below holds.

## 1. Layout

A generated app is a monorepo: deployable apps live in `apps/`. `packages/` is reserved for shared internal libraries an app adds later.

| Path                            | Owns                                                                        |
| ------------------------------- | --------------------------------------------------------------------------- |
| `apps/server/src/core/`         | Action runner, transactional audit and record-change logs, spec projector   |
| `apps/server/src/actions/`      | Business reads and writes. Single declarative source of truth               |
| `apps/server/src/workflows/`    | Durable multi-step flows and scheduled cron                                 |
| `apps/server/src/surfaces/`     | Thin protocol adapters: `http`, `mcp`, `chat`, `webhooks`                   |
| `apps/server/src/integrations/` | External SDKs behind typed ports                                            |
| `apps/server/src/generated/`    | `openapi.json`, `mcp-tools.json`, `events.json`, `reference.md`, `llms.txt` |
| `apps/web/`                     | React UI, present only when `--web` is not `none`                           |

`generated/` is never hand-edited. CI fails on drift.

## 2. Actions are the source of truth

Every business capability is one action module under `actions/`, made with `defineAction`.

An action declares:

- a stable name (`invoices.approve`)
- `kind`: `read` or `write`
- `auth`: `public`, or `session` with the `permission` the actor must hold
- input and output schemas. Output is checked, and fields outside the schema are dropped
- the events it may emit
- fields to `redact` from the audit log
- a handler: an async function returning a `Result` (classic), or a generator function (effect) that `defineAction` wraps in `Effect.fn(name)`. An effect handler that yields nothing may return an Effect instead.

In a session action `ctx.actorId` is a string: the runner refuses the call before the handler runs if there is no actor. `notFound("Invoice", id)` and `conflict(message)` give the standard errors with consistent messages (return them on classic, yield them on effect). They do not take the lock: `.for("update")` stays in the handler.

Surfaces, MCP tools, OpenAPI operations, the typed client, the reference, and `llms.txt` are projections of that list. Adding a capability means adding an action. Adding a surface means calling the action runner.

Law: two surfaces that invoke the same action with the same input and actor produce equivalent results.

## 3. Action runner, audit, and change log

The runner is the only entry to an action handler.

On every call it:

1. Enforces sign-in, then the permission, from `permission_grants`. Workflows and webhooks carry their own fixed grants instead.
2. Validates input at the boundary.
3. For writes, requires an idempotency key. The key belongs to one actor and one action. "Input" means the input after validation, so fields the action does not declare are ignored. The same key with the same input returns the stored result. The same key with different input is a `conflict`. Anonymous callers (public writes without a session) share one key space, so a repeated key from an anonymous caller is never answered with the stored response: the handler still runs only once, and the repeat gets a `conflict` saying the request was already processed. Simultaneous calls with one key run the handler once.
4. Runs reads in a read-only transaction and writes in a read-write one.
5. Rolls the whole write back if the handler returns an error or throws.
6. Commits one `audit_log` row, the `record_changes` rows, any `domain_events`, and the idempotency key with the write.
7. Records failed and forbidden writes in `audit_log` after the rollback. Rejected input is not recorded. Reads are recorded only with `auditRead`. The audit log only ever holds validated input, without undeclared fields.

Handlers write through `ctx.db`, which logs every inserted, updated, and deleted row itself. A table needs a primary key to be written this way, and updates and deletes need a `where`.

### Redaction

- An action's `redact` list replaces those top-level input and output fields with `"[redacted]"` in `audit_log` and in the response stored for its idempotency key. A replay of that key returns the redacted response, so a value such as a token is only ever returned once.
- A table wrapped in `sensitive(table, ["column"])` (from `core/sensitive.ts`) has those columns replaced with `"[redacted]"` in `record_changes.before` and `after`. The handler still gets the real rows.

Unexpected failures are logged with the request id and reported as `internal`, without details.

### Platform tables

| Table               | Holds                                                                                            |
| ------------------- | ------------------------------------------------------------------------------------------------ |
| `audit_log`         | One row per write attempt: actor, action, redacted input and result, idempotency key, request id |
| `record_changes`    | One row per changed record, with `before` and `after`, linked to its audit row                   |
| `domain_events`     | Events an action emitted. Nothing consumes them yet                                              |
| `idempotency_keys`  | Actor, action, key, input hash, and the redacted response. Pruned after 30 days                  |
| `permission_grants` | Which actor holds which permission                                                               |

## 4. Import graph

Allowed direction:

```
surfaces  -> actions -> workflows -> integrations
surfaces, actions, workflows, integrations -> core -> db
actions -> db (schema only)
```

Forbidden:

- `actions` importing `integrations`. A write holds a database transaction open, and a remote call cannot be rolled back. Start a workflow and call the vendor from a step.
- `workflows` importing `actions` or `db`. They change data with `ctx.runAction`.
- `surfaces` importing `integrations` or `workflows`
- `core` importing the app
- vendor SDKs, HTTP clients, or `fetch` anywhere but `integrations/`
- `apps/web` importing anything from the API except the generated client
- import cycles

`checks/dependency-cruiser.mjs` and `checks/oxlintrc.json` enforce this.

## 5. Integrations

An integration is declared with `defineIntegration(name, { method: method({ deadline, key, run }) })` and called as `payments.charge(input)`. Each call runs through `callPort` as `<name>.<method>`. A method must supply:

- `deadline`, which holds even if the adapter ignores the abort signal
- `key`, a function from the input to an idempotency key built from the business record, such as `invoice:<id>:charge`. A random key defeats the purpose, because a retry would look like a new operation. `run` receives the key to send to the vendor.

A call that times out may still have succeeded. Retries are safe only because they send the same key.

## 6. Durable workflows

Workflows live in `workflows/`. Steps may run again after a crash, so each must be idempotent. Workflow code does not read the clock or a random source outside a step.

Both backends use one shape:

```ts
defineWorkflow({
  name: "invoice-payout", // stable: saved histories and runs in progress refer to it
  input, // Zod on classic, Schema on effect
  key: (input) => input.invoiceId, // the run's identity, from the business record
  permissions: ["invoices.mark-paid"], // granted to the actions the workflow runs
  schedule: { cron: "0 3 * * *", input: (scheduledAt) => ({ … }) }, // optional, UTC
  handler, // async function (classic) or generator function (effect)
});
```

- `ctx.startWorkflow(workflow, input)` in an action starts a workflow in the same transaction as the write. If the action rolls back, the workflow never starts. A run with the same `key` never starts twice.
- `key` may be left out only by a workflow that runs on a schedule alone. Its runs are then identified by their input.
- Permissions are declared once, on the workflow. Every action it runs is granted those and no others, with the actor `workflow:<name>`.

### classic (DBOS)

- `APPLICATION_VERSION` is fixed across deploys. DBOS only resumes runs started by the same version, so changing it strands runs in progress.
- A change to the order or names of completed steps goes behind `ctx.patch("stable-name")`, with the old path kept.
- DBOS has no replay check of its own. The one in `core/replay.ts` is ours, and follows the same rules DBOS uses on recovery.
- `workflows/histories/` holds one JSON file per workflow shape that has ever been deployed. `quality:fast` replays each one against the current code, from every point where a deploy could interrupt it. `quality:full` checks that scheduled workflows' current steps are saved.
- When a workflow's steps change, add a history. Delete an old one only when no run of that shape is in progress.

### effect (Effect Workflow)

- `defineWorkflow` builds the Effect `Workflow` with `name` as its tag and `key` as its idempotency key, and a `ClusterCron` for the schedule. `workflowLayers(workflows)` registers them all.
- Side effects run in `step` (a named `Activity` with a schema for its result). Data changes go through `actionStep`, which calls an action with the workflow's permissions and returns its result (typed and checked on replay when given `success`). A step that finished returns its recorded result instead of running again.
- Timers use `DurableClock`. External decisions use `DurableDeferred`.
- State is in Postgres. Any number of servers can run: each one registers in the database and owns a share of the workflows, and when a server stops, the others take over its share.
- Servers reach each other over HTTP on `CLUSTER_HOST:CLUSTER_PORT` (default `127.0.0.1` and a free port). Every request carries `CLUSTER_SECRET`, and the engine refuses any request without it, because a message on that port reaches workflows without going through the action runner.
- On one machine the secret is derived from `BETTER_AUTH_SECRET`. If `CLUSTER_HOST` is anything else, the server will not start without a `CLUSTER_SECRET` of at least 32 characters, the same on every server. A server with a different secret is refused by the others and marked unhealthy.
- The traffic is not encrypted, so across machines keep the port on a private network, or an encrypted one such as WireGuard.
- A server stopped with SIGTERM hands over its runs at once. One that crashes keeps them for up to 10 seconds (`shardLockExpiration`), so a crash recovers in about that long. A workflow started on another server begins within 1 second.
- Steps are matched to the record by name, not position. To change the steps of a deployed workflow, give the new version a new workflow name and leave the old one registered until its runs finish. Renaming or removing a step in place is caught by the replay check.
- `workflows/histories/` works as in classic: `quality:fast` replays each saved run against the current code, from every point where a deploy could interrupt it.

## 7. Surfaces

Surfaces parse the protocol, call the runner, and encode the result.

- `http` exposes `POST /actions/:name`, `GET /openapi.json`, and `/docs`. Errors use the matching HTTP status.
- Every surface refuses a body over 1 MB (`MAX_BODY_BYTES`) with `too_large` (413).
- `/docs` loads the Scalar script from a CDN, pinned to one version and checked against its sha384 hash. Upgrading means changing both in `surfaces/docs-page.ts`.
- `mcp` is a stateless MCP endpoint at `/mcp`, built on the official server package. Write tools take `idempotencyKey` as an argument.
- `chat` accepts a message and may only invoke actions.
- `webhooks` accepts only the sources listed in `webhook-sources.ts`. Each verifies its own signature and runs one fixed action, with the delivery id as the idempotency key.

No surface contains a business rule.

## 8. Auth

`better-auth` owns sessions. Session actions read the actor from the cookie, or from `Authorization: Bearer <session token>`.

- The server does not start without `BETTER_AUTH_SECRET`, unless `DSTACK_ENV=development`, which uses a temporary one.
- `DSTACK_TEST_AUTH=1` lets the `x-dstack-actor` header choose the user. It is refused outside development.
- Signing up grants nothing. A person can run a session action only after a row is added to `permission_grants`.

## 9. Web

`apps/web` is standard React.

- `--web tanstack`: TanStack Start for private workspace apps.
- `--web next`: Next.js for public or SEO apps.
- Tailwind and `components.json` are set up for `shadcn add`.
- `@ui-sdk/react` registers WebMCP tools in the browser.
- TanStack Query calls the generated typed client, `@<app>/api/client`.
- The browser uses one origin. The dev server passes `/actions` and `/api/auth` to the API. Route them the same way in production.

The web package does not import backend internals and does not change when `--backend` changes.

## 10. Quality pipeline

`checks/scripts/quality.ts` is the gate. Hooks, CI, and people all run that file.

| Gate           | Runs                                                                                                                                                                         | Where                              |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------- |
| `quality:fast` | format, structure, locked checks, determinism, migrations, contracts, imports, unused code, lint, types, unit tests, saved workflow histories, Effect diagnostics, web types | pre-push and CI. Needs no database |
| `quality:full` | all of the above, then `tsc` as a reference type check, integration tests against real Postgres, and the web build                                                           | CI                                 |

The files in `checks/` are copied from dstack and locked: `checks/lock.json` holds their SHA-256 fingerprints, and the `locked checks` step fails if one is changed, removed, or added. `dstack lock` records a deliberate change.

Budgets: under 9 seconds for `quality:fast` on a developer machine, and a median under 2 minutes for a pull request.

Formatting uses oxfmt on Node and `bun fmt` on Bun. Both read `.oxfmtrc.json` and `.prettierignore` at the app root and produce the same output, so the runtime can change without reformatting. The pre-commit hook formats staged files.

Integration tests boot the real server in its own process. Each test file creates and drops its own database.

Generated apps gate the `required` CI job on two jobs, `quality:fast` and `quality:full`. The `dstack` repository itself gates `required` on three jobs: `repository`, `example`, and `generated-app`. Make `required` the required check on `main`.

## 11. Runtime

- `--runtime node`: pnpm, `tsx`, Vitest, `node:http`. CI uses Node 26.
- `--runtime bun`: Bun installs, runs, and tests the app, with `Bun.serve`.

Type checking uses the fastest native checker for the runtime: `bun check` on Bun and tsrs on Node. Both are ports of the TypeScript 7 checker, so they report the same errors. `quality:full` also runs `tsc` as a reference and fails if it disagrees. Oxlint is the linter on both runtimes, so the lint rules are one set.

The server listens on IPv4 by default. Set `HOST` to change that. On SIGTERM it finishes requests, then workflow steps, then closes the database.

## 12. Conformance

A revision conforms when `quality:full` passes. That covers:

- `generated/` matches a fresh projection
- the import graph holds
- writes, their audit row, and their change log commit or roll back together
- outbound calls carry deadlines and idempotency keys
- every saved workflow history replays on the current code
