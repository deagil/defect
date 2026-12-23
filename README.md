# Defect

Defect takes the thought out of starting a backend. One command gives you a TypeScript server with the boring but important parts already done, the same way every time: sign-in, roles, organisations, logs, background work, a REST API, MCP tools and a typed client. It can come with a web app too, with sign-in, navigation, account pages and an AI assistant ready to use.

Think of it as `shadcn create` for backends. The code is copied into your project and is yours to change. It runs anywhere there is Postgres, with no other service needed to start.

- [`VISION.md`](VISION.md): why it exists, and what belongs in it
- [`docs/SPEC.md`](docs/SPEC.md): the rules every app keeps
- [`AGENTS.md`](AGENTS.md): how coding agents should work here

## Where it is going

Defect is a thin framework on top of [Effect](https://effect.website). You define a capability once, and Defect turns it into an API, an MCP tool, documentation and a client, with the same permission check and audit log behind each. Inside a definition you write ordinary Effect and Drizzle. There is no private language to learn.

It is built for code that agents write and people do not read line by line. So the easy way has to be the right way, and mistakes should fail to compile, stop the server from starting, or fail a check.

| Stage                                                              | What it gives                                                                                                                      |
| ------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------- |
| [M1](https://github.com/deagil/defect/milestone/1) Core            | Done. Actions, logs, roles, organisations, workflows, passkeys, MCP sign-in, tracing                                               |
| [M2](https://github.com/deagil/defect/milestone/2) On plain Effect | Nearly done. Services, declared errors, access rules and REST. Internal tidying is left                                            |
| [M3](https://github.com/deagil/defect/milestone/3) Batteries       | Nearly done. Email, file storage, rate limits and account pages. Social sign-in, two-factor and account pages for Next.js are left |
| [M4](https://github.com/deagil/defect/milestone/4) First real app  | Started. `update` brings fixes to apps already made. A way to deploy, and a real product, are left                                 |
| [M5](https://github.com/deagil/defect/milestone/5) More features   | Started. The AI assistant, paged lists and hints for MCP tools are done. Billing, events and live updates are left                 |
| [M6](https://github.com/deagil/defect/milestone/6) Later           | Deeper testing, and publishing                                                                                                     |

It is not published to npm yet, and has not run a real product. There is no Dockerfile or deploy guide yet either: [`docs/SPEC.md`](docs/SPEC.md#9-web) says which paths production has to pass on to the server. Some of the Effect modules it uses are still marked unstable, so versions are pinned.

## Start an app

To pick what you want on a page and copy the finished command, open [deagil.github.io/defect/create](https://deagil.github.io/defect/create/). Or start in the terminal, in the folder where you keep your projects:

```sh
npx --allow-git=root github:deagil/defect new
```

That makes a new folder there, with a git repository of its own. You do not need a copy of this repository. You need Node, Docker, and Bun 1.5 or pnpm. The first run takes about 20 seconds, because npm builds Defect from GitHub.

It asks what you want step by step: arrows to move, space to switch a feature on or off, enter to go on. Then it offers to install the packages, and prints the command that makes the same app without asking.

Then, with [Docker](https://docker.com) open:

```sh
cd my-app
bun install     # pnpm install with --runtime node
bun dev         # pnpm dev. Then open http://localhost:3000
```

`dev` starts everything the app needs: its database in Docker, the server, which makes its tables, the web app, and [Drizzle Studio](https://local.drizzle.studio) to look at the data. There is nothing to set up or fill in. Each app has a database and a port of its own, so several can run on one machine. To use a Postgres of your own, set `DATABASE_URL` in `.env`. `dev` then needs Docker only if a feature has a service of its own. For pages that need no data, `bun run dev:web` starts only the web app, without Docker.

The web app is on port 3000, with the server behind it on 3001. People only ever use the first: `/api`, `/mcp` and `/docs` are passed on. Without a web app, the server has port 3000 itself.

Every answer can be given as a switch, and it asks only for the rest. With a name, a web app and a runtime it asks nothing, which is what a script or an agent needs:

```sh
npx --allow-git=root github:deagil/defect new --name my-app --web tanstack --runtime bun
```

| Switch           | Values                                                                                                                                     | Default    |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ---------- |
| `--web`          | `tanstack`, `next` or `none`                                                                                                               | `tanstack` |
| `--runtime`      | `bun` or `node`. Fixed once the app exists                                                                                                 | `bun`      |
| `--multi-tenant` | One database for many organisations. Fixed once the app exists                                                                             | off        |
| `--web-only`     | Only the web app: no server, database, sign-in or features. Fixed once the app exists                                                      | off        |
| `--with`         | Features to add, from the list below, separated by commas                                                                                  |            |
| `--without`      | Features to leave out: `mcp`, `docs`                                                                                                       |            |
| `--preset`       | A look for the web app, from [shadcn/create](https://ui.shadcn.com/create): its code, or a style such as `nova`. Installs the packages too |            |
| `--dir`          | Where to put it                                                                                                                            | the name   |
| `--yes`          | Take the defaults for the rest, and ask nothing                                                                                            | off        |

These are the features. One that needs another brings it along.

| Feature     | What it adds                                                                              | Needs            |
| ----------- | ----------------------------------------------------------------------------------------- | ---------------- |
| `mcp`       | An MCP endpoint at `/mcp`, with a tool for every action. On unless left out               |                  |
| `docs`      | An API reference page at `/docs`. On unless left out                                      |                  |
| `workflows` | Work that finishes even if the server stops                                               |                  |
| `email`     | Email through Resend: sign-in codes, password reset, address verification and invitations | `workflows`      |
| `storage`   | Uploads and downloads with S3 or any service like it, and a local folder in development   | `workflows`      |
| `passkeys`  | Sign-in with passkeys                                                                     |                  |
| `otel`      | OpenTelemetry traces of actions, SQL and vendor calls                                     |                  |
| `shell`     | Navigation, search, account and settings pages, and commands that agents can run          | `--web tanstack` |
| `assistant` | An AI chat beside every page, which reads the page and runs the app's actions             | `shell`          |

Features can change later: run the same command in the app's folder with `add workflows`, `remove workflows`, or `features` for the list. `update` brings an app up to the latest Defect, and keeps what you changed.

### Just a web app

For a site or an app that has no data of its own, add `--web-only`, or pick "Just a web app":

```sh
npx --allow-git=root github:deagil/defect new --name my-site --web next --runtime bun --web-only
```

That is `shadcn create` with more decided: the theme and components, stepped forms, tools for browser agents, the checks, hooks and CI. It has no server, database or sign-in, so `dev` needs no Docker, and the features that need a server cannot be added. Whether an app has a server is fixed once it exists.

## The framework

An app is made of four kinds of definition. Each says what something is, and Defect does the parts that would otherwise be written again each time.

| Definition          | Answers                                     | What Defect adds                                                                  |
| ------------------- | ------------------------------------------- | --------------------------------------------------------------------------------- |
| `defineAction`      | What can this app do?                       | Route, MCP tool, docs, client, access check, transaction, audit log, safe repeats |
| `defineAccess`      | Who can see and change which records?       | The check before each action, and a filter on every query                         |
| `defineWorkflow`    | What must finish, even if the server stops? | Saved steps, retries, schedules                                                   |
| `defineIntegration` | How do we call that vendor?                 | A deadline, an idempotency key and an error report for each call                  |

They fit together like this:

```mermaid
flowchart LR
  web[Web app] & rest[REST] & mcp[MCP] & hook[Webhook] --> runner
  subgraph runner [Action runner]
    direction TB
    check[Check access and input] --> handler[Your handler] --> save[Save data and logs together]
  end
  runner --> workflow[Workflow] --> vendor[Integration]
  workflow -- its steps run actions --> runner
```

The examples below are cut down from [`examples/effect`](examples/effect), an invoice app you can run.

### `defineAction`: what the app can do

Every read and write of the business is an action.

```ts
export const invoicesApprove = defineAction({
  name: "invoices.approve",
  kind: "write",
  http: "POST /invoices/:invoiceId/approve",
  access: invoiceAccess.can("approve", "invoiceId"),
  label: { running: "Approving an invoice", done: "Approved an invoice" },
  description: "Approve an open invoice and start its payout.",
  input: Schema.Struct({ invoiceId: Schema.String }),
  output: Schema.Struct({ invoiceId: Schema.String, approvedBy: Schema.String }),
  errors: [InvoiceInWrongStatus, NotFound],
  handler: function* ({ invoiceId }) {
    const invoices = yield* Invoices;
    const actor = yield* CurrentActor;
    const { amountCents } = yield* invoices.lockIn(invoiceId, ["open"]);
    yield* invoices.update(invoiceId, { status: "approved", approvedBy: actor.id });
    yield* startWorkflow(invoicePayout, { invoiceId, amountCents });
    return { invoiceId, approvedBy: actor.id };
  },
});
```

That gives you `POST /api/v1/invoices/:invoiceId/approve`, an MCP tool, an entry in the API reference, and `api.call("invoices.approve", { invoiceId }, key)` in the web app.

When someone calls it, the runner:

1. Checks who they are, whether they may do this, and that the input fits.
2. Opens a transaction. If this idempotency key was used before, it returns the saved result and stops.
3. Runs the handler, which asks for what it needs: `Db`, `CurrentActor`, or a service of your own such as `Invoices`.
4. Saves the data, who did it, what changed, and any workflow to start, all together or not at all.

If the handler fails with one of its `errors`, everything it wrote is undone, and the caller gets that error by name. Failing in a way that is not listed does not compile.

### `defineAccess`: who can see and change what

One set of rules for each table that needs them.

```ts
export const invoiceAccess = defineAccess(invoices, {
  owner: { who: owner("ownerId"), view: "all" },
  approver: { who: permission("invoices.approve"), view: "all", can: ["approve"] },
});
```

A rule can also be about single fields, with `view: ["name", "website"]` or `allExcept("bankDetails")`. A hidden field is missing from the answer, and the client's types say it can be. `generated/access.md` lists who sees and changes what, so a change is easy to spot in a pull request.

A rule can follow links between tables, such as "mentors see the companies they are paired with, until the pairing ends". An action names the ability it needs. Every query in every action also leaves out rows the caller may not see, so a handler cannot forget the rules. A link between the wrong columns stops the server from starting.

There are also rules for secret links, such as "reply to this invitation" in an email. In apps with organisations, Postgres holds a second lock between them.

### `defineWorkflow`: what has to finish

For work that takes several steps, or calls someone else's service.

```ts
export const invoicePayout = defineWorkflow({
  name: "invoice-payout",
  input: Schema.Struct({ invoiceId: Schema.String, amountCents: Schema.Finite }),
  key: ({ invoiceId }) => invoiceId, // the same invoice never starts a second payout
  permissions: ["invoices.mark-paid"],
  handler: function* (invoice) {
    const charge = yield* step({ name: "charge", success: Charge, execute: Payments.charge(invoice) }).pipe(
      Effect.orDie,
    );
    yield* actionStep({
      name: "invoices.markPaid",
      input: { invoiceId: invoice.invoiceId, chargeId: charge.id },
    }).pipe(Effect.orDie);
  },
});
```

Each finished step is saved in Postgres. If the server stops halfway, another one carries on from there. A step that was running at that moment can run again, which is why vendor calls carry a key. A workflow changes data only by running actions, so its work is in the audit log too.

This version gives up if a step fails. The [real one](examples/effect/apps/server/src/workflows/invoice-payout.workflow.ts) handles declined cards, lost replies and refunds, and the compiler asks about each.

### `defineIntegration`: how to call a vendor

The only place a vendor may be called.

```ts
const settings = Config.all({ url: Config.URL("PAYMENTS_URL") });

export const Payments = defineIntegration("payments", settings, {
  charge: method({
    deadline: "5 seconds",
    key: (invoice: { invoiceId: string; amountCents: number }) => `invoice:${invoice.invoiceId}:charge`,
    run: ({ amountCents }, { idempotencyKey, settings: { url } }) =>
      HttpClient.post(new URL("/charges", url), {
        headers: { "idempotency-key": idempotencyKey },
        body: HttpBody.jsonUnsafe({ amountCents }),
      }).pipe(
        Effect.flatMap(HttpClientResponse.filterStatusOk),
        Effect.flatMap(HttpClientResponse.schemaBodyJson(Charge)),
      ),
  }),
});
```

The key comes from the record, so a retry is the same charge to the provider and not a second one. The server does not start with a missing or wrong setting. A test swaps the vendor for `Payments.fake({ charge: … })`, with no HTTP server. Integrations are called from workflow steps and never from actions, because an action can be undone and a charge cannot.

### Services: logic you share

Logic that several actions need goes in a plain Effect service, in `services/`. Defect adds nothing of its own here. The server does not compile if a service that something uses is not provided.

## What is in an app

| Folder in `apps/server/src/` | What goes there                                                        |
| ---------------------------- | ---------------------------------------------------------------------- |
| `actions/`                   | One file for each action                                               |
| `access/`                    | Access rules, one file for each table that has them                    |
| `services/`                  | Logic that actions and workflows share                                 |
| `workflows/`                 | Workflows, with a saved run of each to test changes against            |
| `integrations/`              | Vendors                                                                |
| `db/`                        | Tables and migrations                                                  |
| `surfaces/`                  | HTTP, MCP, chat and webhooks. They call the runner and hold no rules   |
| `core/`                      | Defect itself                                                          |
| `generated/`                 | The API description, MCP tools, reference and client. Never edit these |

`apps/web/` is ordinary React, and uses only the generated client. Imports that break this layout fail a check.

Underneath: Effect 4.2 for HTTP, schemas and workflows, Drizzle on Postgres, and better-auth for sign-in. An earlier backend on Hono, Zod and DBOS is kept on the `classic` branch and gets no new work.

## The web app

Every web app starts with shadcn components, light and dark, and:

- **A sign-in page** at `/sign-in`, with a code by email if the app has the `email` feature, and a password if not.
- **Stepped flows.** `components/flow` asks questions one at a time, for onboarding or a long form.
- **Tools for agents.** An agent in the browser can read and work the page through WebMCP.

With TanStack Start, two features add more:

- **`shell`** is the frame around your pages: a sidebar, tabs at the bottom on a phone, search, dialogs, and home, settings and account pages. Apps with organisations get a members page. In development, `/dev/gallery` shows every component and lets you tune the theme.
- **`assistant`** is a chat that acts as the person using it, so it can do nothing they cannot, and it asks before it runs an action that writes. It needs a key for Anthropic or Vercel AI Gateway. Without one, the rest of the app still works.

[`docs/SPEC.md`](docs/SPEC.md#9-web) describes each of these in full.

## Quality gates and CI

`checks/scripts/quality.ts` is the gate. Hooks, CI and people all run that file, in generated apps too.

| Gate           | What it runs                                                                                                                                                  | Budget                                   |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| `quality:fast` | format, structure, determinism, migrations, contracts, imports, unused code, lint, types, unit tests, saved workflow histories, Effect diagnostics, web types | under 9 seconds; pre-push; no database   |
| `quality:full` | everything in `quality:fast`, then integration tests against real Postgres and the web build                                                                  | under 2 minutes median on a pull request |

[`VISION.md`](VISION.md#seven-determinism-layers) says which kind of mistake each layer of checks is there to catch.

## Working on Defect

| Path               | What it is                                                                                                                                                      |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `backends/effect/` | The server every app starts from                                                                                                                                |
| `examples/effect/` | The invoice app, mostly copied from the backend                                                                                                                 |
| `checks/`          | The checks copied into every app                                                                                                                                |
| `cli/`             | `defect new`, `add`, `remove`, `features` and `update`, and the web templates                                                                                   |
| `site/`            | The home page, and the page that builds a `defect new` command. `pnpm site` makes both, with the preview in `site/preview/`, and main puts them on GitHub Pages |
| `.agents/skills/`  | Instructions for agents: `defect-core`, `backend-effect`, and others                                                                                            |
| `plugins/`         | Written recipes for billing and docs, not installable yet. The one for AI chat is older than the `assistant` feature                                            |

Many files are copies. Change the source, never the copy:

```sh
pnpm sync      # copies the backend, checks, docs and skills into the example
pnpm generate  # after changing an action in the backend
```

The backend is written for apps with organisations. Marked regions hold the single-tenant version of a line, as `cli/src/tenancy.ts` explains.

Before a pull request:

```sh
pnpm format && pnpm check:sync && pnpm lint && pnpm test:repo
export DATABASE_URL=postgres://defect:defect@127.0.0.1:5432/defect   # may create databases
(cd examples/effect && pnpm quality:full)
pnpm smoke --web none --runtime node                                 # makes an app and tests it
```

Work is tracked in [issues](https://github.com/deagil/defect/issues) and [milestones](https://github.com/deagil/defect/milestones).
