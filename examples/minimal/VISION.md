# Vision

dstack is a living specification and starter for applications that coding agents can change safely. Agents take the shortest path. The repository makes that path the correct one.

This document says why. `SPEC.md` says what a conforming app must guarantee. `AGENTS.md` is the operating manual. Checks in `checks/` fail when the structure drifts.

## Agent-first development

A person working through an agent should be able to trust the result without reading every line. That trust comes from the codebase, not from a longer prompt.

dstack apps share one shape:

- `packages/api/src/actions/` is the single source of truth for business reads and writes.
- `packages/api/src/core/` runs those actions, writes the audit log and record-change log in the same transaction, and projects the action list into `generated/`.
- `packages/api/src/surfaces/` adapts HTTP, MCP, chat, and webhooks. Surfaces contain no business logic.
- `packages/api/src/integrations/` is the only place an external SDK may be imported. Every outbound call has a deadline and an idempotency key.
- `packages/api/src/workflows/` holds durable multi-step flows and scheduled cron.
- `packages/web/` is standard React. It consumes the generated typed HTTP client and stays decoupled from the backend choice.

The CLI is `dstack new`. Three switches choose the stack:

- `--backend classic | effect` (default `classic`)
- `--web tanstack | next | none` (default `tanstack`)
- `--runtime bun | node` (default `bun`)

## Seven determinism layers

Lauren Tan (@poteto) ranks the places a correction can live. Layers 1–6 fail on their own. Layer 7 is prose, and it does nothing when an agent skips it. A rule belongs in the highest layer that can hold it.

| Layer              | What dstack puts there                                                                                                                      |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. Codebase shape  | One folder per job. Illegal imports fail. Dead paths are deleted so agents cannot copy them.                                                |
| 2. Static analysis | Strict types, typed Oxlint, `no-floating-promises`, landmine rules, dependency-cruiser, knip, and Effect diagnostics on the Effect backend. |
| 3. Testing         | Behavior, contracts, and structure. Generated artifacts are compared to a fresh projection.                                                 |
| 4. Formal methods  | Not used yet. Candidates are workflows that combine retries, money, and concurrent approvals.                                               |
| 5. Runtime         | Boundary validation, permissions, transactional audit, deadlines, idempotency keys, and durable recovery after a crash.                     |
| 6. Feedback loop   | `quality:fast` under 9 seconds on pre-push and CI. `quality:full` under 2 minutes median on pull requests, against real Postgres.           |
| 7. Agent judgment  | `AGENTS.md` and skills, only for decisions the layers above cannot make.                                                                    |

Enforce with structure. Prose explains the why and the remaining judgment calls.

## Fast CI and the platform verdict

The platform verdict is the required check on the pull request. Local `quality:fast` runs the same commands CI runs for that job. A green laptop and a red required check means the change is not done.

`quality:fast` is the pre-push gate: format, lint, types, imports, unused code, structure, determinism, migrations, contract drift, workflow replay, and unit tests. Budget: under 9 seconds.

`quality:full` adds integration tests against real Postgres, including the running server. Budget: under 2 minutes median.

CI splits those jobs, cancels superseded runs, and gives every required check a timeout. A skipped required check is a failure.

## Postgres-first portability

Every dstack app runs anywhere `DATABASE_URL` points at Postgres. Auth, audit, change logs, idempotency keys, and durable workflow state live in that database.

No host, queue, or object store is required to boot the API. Plugins may add Stripe, Resend, or a model provider behind `integrations/`. Removing a plugin removes its adapter and leaves the action list intact.

Vendor lock-in is a portability bug. If a feature only works on one platform, it does not belong in the starter.
