# Vision

dstack takes the thought out of starting a backend. One command gives a new project everything that is boring but important, already done, done well, and done the same way every time.

It is to backends what `shadcn create` is to a web app's shell. It does the job Supabase does on day one, without tying the app to a vendor: every dstack app runs anywhere there is Postgres.

This document says why, and what belongs here. `docs/SPEC.md` says what a conforming app must guarantee. `AGENTS.md` is the operating manual.

## The problem

Every serious project needs sign-in, roles and permissions, logging, background work, email and files. Built by hand, each project does them slightly differently, and each difference is something to get wrong. A hosted platform solves that, but then the app belongs to the platform.

## The promise

1. **Batteries included.** A new app starts with the parts every serious app needs. Common extras are one `dstack add` away. A part is not finished until a person can use it from start to finish: sign-in without a password reset is not sign-in.
2. **Define once.** A capability is one action. It becomes a typed HTTP API, an MCP tool, documentation and a typed client, with the same permission check and audit trail behind each.
3. **Yours, on plain Postgres.** The code is copied into your project. No host, queue or object store is needed to start the API, and a feature that only works on one platform does not belong in the starter.
4. **Safe for agents to change.** The owner does not read every line, so the repository has to earn that trust. The easy path is the correct one, and mistakes fail a check.

The fourth makes the first three last. It is not the goal by itself.

## What belongs

Ask of any piece of work: **would the next project otherwise build this again, slightly differently?** If so, it belongs here. If only one kind of project needs it, it is a feature to add, or not dstack's job.

When choosing what to do next, a missing battery comes before a better guardrail, and a guardrail that would have caught a real mistake comes before one that might.

| Every app needs                                       | Today                                                               |
| ----------------------------------------------------- | ------------------------------------------------------------------- |
| Sign-in and accounts                                  | Email and password, passkeys, MCP sign-in. No reset or verification |
| Roles and permissions                                 | Yes                                                                 |
| Rules for who can see and change which records        | Yes, for whole records. Not for single fields yet                   |
| Organisations that cannot see each other's data       | Yes, chosen at creation                                             |
| A record of who did what, what changed and what broke | Yes                                                                 |
| Background and scheduled work that survives a crash   | Yes                                                                 |
| A typed API, MCP tools and documentation              | Yes                                                                 |
| Email                                                 | Not yet                                                             |
| Sign-in and account screens                           | Not yet                                                             |
| File storage                                          | Not yet                                                             |
| Rate limiting                                         | Not yet                                                             |
| Billing                                               | A written recipe                                                    |
| Somewhere to deploy                                   | Not yet                                                             |
| Updates for apps already made                         | Not yet                                                             |

Not planned: a hosted service, a visual database editor, or support for databases other than Postgres.

## How it is built

**A thin framework of our own.** dstack owns the parts that were being rebuilt each time: the action definition, the runner that applies permissions, logging and safe repeats, and the step that turns actions into HTTP and MCP. Inside a handler, code is ordinary Effect and Drizzle. There is no private language to learn.

**One backend, on Effect.** Effect puts a function's failures and needs in its type, so the compiler can tell an agent what it forgot. It also covers retries, timeouts, scheduling, tracing and workflows in one toolkit. The price is that some of its modules are still marked unstable, so versions are pinned and upgrades are deliberate. An earlier backend is kept on the `classic` branch.

**One shape for every app:**

- `apps/server/src/actions/` is the single source of truth for business reads and writes.
- `apps/server/src/core/` runs those actions, writes the action log and change log in the same transaction, and projects the action list into `generated/`.
- `apps/server/src/surfaces/` adapts HTTP, MCP, chat, and webhooks. Surfaces contain no business logic.
- `apps/server/src/integrations/` is the only place an external SDK may be imported. Every outbound call has a deadline and an idempotency key.
- `apps/server/src/workflows/` holds durable multi-step flows and scheduled cron.
- `apps/web/` is standard React. It uses the generated client and knows nothing of the server's internals.

## Where the ideas come from

- **Supabase** for how much is ready on day one.
- **shadcn** for copying code in, so it is yours to change.
- **Dune**, Cursor's internal framework, for making the easy path the only path.
- **Rat Stack** for defining a capability once and projecting it to each protocol with Effect.

## Seven determinism layers

This is how the fourth promise is kept.

Lauren Tan (@poteto) ranks the places a correction can live. Layers 1–6 fail on their own. Layer 7 is prose, and it does nothing when an agent skips it. A rule belongs in the highest layer that can hold it.

| Layer              | What dstack puts there                                                                                                            |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------- |
| 1. Codebase shape  | One folder per job. Illegal imports fail. Dead paths are deleted so agents cannot copy them.                                      |
| 2. Static analysis | Strict types, typed Oxlint, `no-floating-promises`, landmine rules, dependency-cruiser, knip, and Effect diagnostics.             |
| 3. Testing         | Behavior, contracts, and structure. Generated artifacts are compared to a fresh projection.                                       |
| 4. Formal methods  | Not used yet. Candidates are workflows that combine retries, money, and concurrent approvals.                                     |
| 5. Runtime         | Boundary validation, permissions, transactional audit, deadlines, idempotency keys, and durable recovery after a crash.           |
| 6. Feedback loop   | `quality:fast` under 9 seconds on pre-push and CI. `quality:full` under 2 minutes median on pull requests, against real Postgres. |
| 7. Agent judgment  | `AGENTS.md` and skills, only for decisions the layers above cannot make.                                                          |

Enforce with structure. Prose explains the why and the remaining judgment calls.

## Fast CI and the platform verdict

The platform verdict is the required check on the pull request. Local `quality:fast` runs the same commands CI runs for that job. A green laptop and a red required check means the change is not done.

`quality:fast` is the pre-push gate: format, lint, types, imports, unused code, structure, determinism, migrations, contract drift, workflow replay, and unit tests. Budget: under 9 seconds.

`quality:full` adds integration tests against real Postgres, including the running server. Budget: under 2 minutes median.

CI splits those jobs, cancels superseded runs, and gives every required check a timeout. A skipped required check is a failure.
