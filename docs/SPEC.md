# Defect specification v1

Principles govern evolution. Laws govern conformance. In the Defect repository, `VISION.md` explains why. This file names the laws a Defect app must keep.

An app conforms when the checks in `checks/` pass on that revision and the observable behavior below holds.

## 1. Layout

A generated app is a monorepo: deployable apps live in `apps/`. `packages/` is reserved for shared internal libraries an app adds later.

| Path                            | Owns                                                                        |
| ------------------------------- | --------------------------------------------------------------------------- |
| `apps/server/src/core/`         | Action runner, transactional action and change logs, spec projector         |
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
- `http`: its address, such as `POST /invoices/:invoiceId/approve`
- `access`: who may run it. `"public"`, `permission("invoices.export")`, or a rule of the record it is about
- `sessionOnly`, for things a person must do by hand
- `mcp: "hidden"`, to keep it from MCP clients, and `destructive` (section 7)
- `label`: what a person reads while the assistant runs it, and after: `{ running: "Listing files", done: "Listed files" }`. Every action that agents can run needs one, or `spec:generate` fails
- input and output schemas. Output is checked, and fields outside the schema are dropped
- the errors it may fail with, beyond the usual ones
- the events it may emit
- fields to `redact` from the action log
- `rateLimit` and `maxResultBytes`, if the defaults do not suit it (section 3 and Lists below)
- a handler: a generator function that `defineAction` wraps in `Effect.fn(name)`. A handler that yields nothing may return an Effect instead.

The handler is ordinary Effect code. It receives the input and asks for the rest:

```ts
handler: function* ({ invoiceId }) {
  const invoices = yield* Invoices; // a service of the app
  const actor = yield* CurrentActor;
  const { id } = yield* invoices.lockIn(invoiceId, ["open"]);
  yield* invoices.update(id, { status: "approved", approvedBy: actor.id });
  yield* emit("invoices.approved", { invoiceId: id });
  return { invoiceId: id };
},
```

### What a handler can ask for

The runner provides these for one call (`core/context.ts`):

| Service                   | In              | What it is                                                                 |
| ------------------------- | --------------- | -------------------------------------------------------------------------- |
| `ReadDb`                  | every action    | The database for reading, inside the call's transaction                    |
| `Db`                      | writes          | The same, with writes, each kept in the change log                         |
| `CurrentActor`            | session actions | The caller's `id`, never empty: the runner refuses a call without an actor |
| `CurrentRequest`          | every action    | The request id, the idempotency key, and an actor id that may be null      |
| `emit(event, payload)`    | writes          | Stores a domain event with the write                                       |
| `startWorkflow(flow, in)` | writes          | Starts a workflow if the write commits. Part of the `workflows` feature    |

Asking for something this kind of action does not have, such as `Db` in a read, does not compile. Neither does asking for `AppDb`, the raw client, which has no transaction and no change log.

Logic that several actions or workflows share goes in a service of the app, in `services/`: a `Context.Service` class with a layer, merged into `ServicesLive` in `services/index.ts`. The server does not compile while a service that something uses is missing there. A service's methods can use `Db` and the others above, and then only work inside an action.

### Errors

An action lists every way it can say no that a caller could act on, in `errors`. A handler that fails with anything else does not compile.

```ts
export class InvoiceInWrongStatus extends Schema.TaggedError<InvoiceInWrongStatus, { readonly brand: unique symbol }>()(
  "InvoiceInWrongStatus",
  { message: Schema.String, invoiceId: Schema.String, status: Schema.String },
  { httpApiStatus: 409 },
) {}
```

- The caller gets `{ code: "InvoiceInWrongStatus", message, details: { invoiceId, status } }` with that HTTP status, or 409 if none is given. OpenAPI and the client have the type, and the MCP tool's description names it.
- Defect's own are in `core/failures.ts`: `NotFound` (yield `notFound("Invoice", id)`), `Conflict`, `Forbidden` and `InvalidInput`. Callers see them as `not_found`, `conflict`, `forbidden` and `invalid_input`. The last two can come from the runner in any action, so they need no declaring.
- A failed query needs no declaring either. It is not the caller's fault, so it is reported and they get `internal`.
- `redact` covers the fields of errors in the logs. The caller still gets them.
- In `actions/` and `services/`, `Effect.orDie`, `Effect.die` and promise wrappers such as `Effect.promise` are lint errors, because each hides a failure from this list.

Surfaces, MCP tools, OpenAPI operations, the typed client, the reference, and `llms.txt` are projections of that list. Adding a capability means adding an action. Adding a surface means calling the action runner.

Law: two surfaces that invoke the same action with the same input and actor produce equivalent results. A surface may refuse an action altogether, as MCP does with hidden ones.

### Over HTTP

Each action has one route under `/api/v1`, made by Effect's `HttpApi` from its `http` line (`core/http-api.ts`).

- A read is a `GET`, and a write is not. Name the thing and let the method say what happens to it: `PATCH /companies/:companyId`. For something that is not a plain change, add a word: `POST /invoices/:invoiceId/approve`.
- Inputs named in the path come from the path. The rest are in the query for `GET` and `DELETE`, where a list repeats its name (`?status=open&status=paid`), and in a JSON body otherwise. If every field of the body is optional, no body is needed.
- An input the action does not have is a 400 that names it, over HTTP and MCP alike.
- The answer is the output itself with a 200, or a 204 if there is none. A failure is `{ "error": { "code", "message", "details"? } }` with its own status.
- Writes need an `Idempotency-Key` header.
- These do not compile or stop the server: two actions with one route, a path parameter that is not an input, and a `redact` field in the URL, where proxies and browsers would keep it.

### Lists

An action that lists things gives them in pages, the same way on every surface. Spread `pageInput` and `pageOutput` (`core/paging.ts`) into its schemas:

```ts
input: Schema.Struct({ status: Schema.optionalKey(Status), ...pageInput }), // cursor and limit
output: Schema.Struct({ invoices: Schema.Array(Invoice), ...pageOutput }), // nextCursor
handler: function* ({ status, ...page }) {
  const { rows, nextCursor } = yield* invoiceAccess.page({
    ...page,
    where: status && eq(invoices.status, status),
    by: descending(invoices.createdAt, invoices.id),
  });
  return { invoices: rows, nextCursor };
},
```

- A caller passes `nextCursor` as `cursor`, with the same filters, until it is null. `limit` is 50 unless they say otherwise, and 200 at most.
- For a table without access rules, use `paged(page, by, (parts) => query)`, which gives the parts of the query to put in.
- A cursor holds the sort values of the last row, not a count. So a row that arrives or goes between two pages makes no other row appear twice or not at all. A row whose own sort value changes can move past the reader, so sort by something that stays the same where that matters.
- End `by` with the id, so that no two rows are equal. A column that can be null is refused. All columns go in one direction. Give a large table an index on them.
- The caller can read a cursor, so do not sort by something they may not see. `page` of access rules leaves out rows where they may not, as `select` does. A cursor from another list, or a made-up one, is `invalid_input`.
- Each page is a call of its own: access, rate limits and logs apply to every one.

**A read returns 100 KB at most** (`MAX_RESULT_BYTES`), as JSON, because more would flood an agent's context. A larger result is refused with `result_too_large` (422), and the message names the inputs that make it smaller. It is never cut short without a word. `maxResultBytes` gives an action a limit of its own. Writes have none, since they have already happened.

### Who can see and change a record

A permission covers a whole app. Most questions are about one record: staff see their company, a mentor sees the companies they are paired with. Those are access rules, one `defineAccess` per table, in `access/`:

```ts
const mentorOf = link(pairing, { from: "mentorId", to: "companyId", where: { endedAt: null } });

export const companyAccess = defineAccess(company, {
  backOffice: { who: permission("companies.manage"), view: "all", edit: "all", can: ["archive"] },
  staff: { who: memberOf(companyStaff, { role: "staff" }), view: "all" },
  mentor: { who: linked([mentorOf]), view: "all" },
  anyone: { who: signedIn, when: { status: "public" }, view: "all" },
});
```

- **Each rule adds access.** There is no rule that takes it away. No rule means nobody.
- **An action names the ability it needs:** `companyAccess.edit("companyId")` or `companyAccess.can("archive", "companyId")`, where `companyId` is the input holding the record's id. The runner checks it before the handler. A record the caller cannot see is `not_found`, and one they can see but not change is `forbidden`. A repeat with the same idempotency key gets its stored result without a new check.
- **A list uses `companyAccess.list`.** Anyone signed in may call it, and gets the rows they may see.
- **For pages that strangers read, use `who: anyone`**, usually with a `when`, such as `when: { status: "published" }`. Give the action that lists them `access: "public"`: strangers get what that rule shows, and people who match other rules get more. Such a rule can only show things. With `edit` or `can` the server does not start.
- **Handlers cannot forget the rules.** In every action, `Db` and `ReadDb` leave out rows of a table with rules that the caller may not see, in joins and aliases too. They update and delete only rows the caller may edit, or the record the action was allowed for. To read past the rules, say so: `permission("companies.export", { everyRow: [company] })`.
- **A path is made of links.** `link` is one table that joins the person to the record, and `linked` puts several in a row. `memberOf`, `owner` and `signedIn` are shorter ways to say common ones. `having` asks for a row beside another, and `same` says that a later step is about the same thing as an earlier one.
- **Wrong paths stop the server.** Foreign keys say what each column means, so a swapped or unrelated column is refused. So is a link that leaves out a column such as `endedAt`: write `endedAt: null`, or `endedAt: anything` if ended links should count.
- **Workflows and webhooks are not people.** They only match `permission` rules, with the permissions they were given, and rules for `anyone`.

**Fields.** `view` and `edit` take `"all"`, a list, or `allExcept("bankDetails")`. Someone matched by several rules sees the fields of all of them, record by record.

- Read a table that has hidden fields with `companyAccess.select({ where, orderBy, limit })`. A field the caller may not see is missing from the row, and its type says it can be. So the output schema needs `Schema.optionalKey` for it, or the action does not compile, and web code has to deal with it being absent.
- A plain query that touches such a field fails for everyone, the admin included, so the first test finds it. That covers whole rows, joins, expressions, filters and sorting. `select` allows filtering and sorting by one, and leaves out rows where the caller may not see it.
- `select({ everyField: true })` gives the whole row, for a decision the handler makes. Do not return the hidden fields.
- Changing a field the caller may not edit is `forbidden`, and changes nothing. An action that uses a named ability, such as `can("approve", …)`, may change what it needs to.
- Once one rule names fields, every column must be named in some rule or in `unlisted`. A new column stops the server until someone decides.
- `recordHistory` leaves out the same fields.

**Secret links** let someone in without signing in, such as "reply to this invitation" in an email.

```ts
export const guestAccess = defineAccess(
  guest,
  { invited: { who: linkHolder, view: ["name", "reply"], can: ["reply"] } },
  { unlisted: ["linkHash", "linkEndsAt"], link: { hash: "linkHash", expires: "linkEndsAt" } },
);
```

- `newLink()` (`core/secret-link.ts`) gives a `secret` for the link and a `hash` for the column. The secret is not stored. Give the column an index. Saving another hash, or none, stops the old link.
- An action with `access: guestAccess.byLink("reply")` runs for whoever has the link, and gets the record's id from `yield* CurrentLink`. `Db` and `select` show that record and what `linkHolder` rules give, and nothing else.
- The secret comes in the `x-defect-link` header, so it is in no URL of the API and no log. In the web app: `createClient("", () => ({ "x-defect-link": secret }))`. The page the email links to has it in its own address, so put it after a `#`, which browsers do not send.
- `action_log.via_ref` says which record's link was used. These actions are not MCP tools.

**`sessionOnly: true`** keeps an action for people signed in to the app itself. Access tokens, MCP clients and workflows are refused, and it is not an MCP tool.

`generated/access.md` shows every rule as a table, so a change to who sees what is easy to spot in a pull request. Types refuse a broken rule but not a wrong one: test yours with `compareAccess` (`tests/support/compare-access.ts`), on scrambled data.

Not covered: who may create a record (the action's `access` decides), a table named only in raw text, and database views, which need rules of their own.

## 3. Action runner and logs

The runner is the only entry to an action handler.

On every call it:

1. Enforces sign-in, then the action's `access`: a permission the actor holds through a role or a direct grant (§8), or a rule of the record. Workflows and webhooks carry their own fixed grants instead.
2. Validates input at the boundary.
3. For writes, requires an idempotency key. The key belongs to one actor and one action. "Input" means the input after validation, so fields the action does not declare are ignored. The same key with the same input returns the stored result. The same key with different input is a `conflict`. Anonymous callers (public writes without a session) share one key space, so a repeated key from an anonymous caller is never answered with the stored response: the handler still runs only once, and the repeat gets a `conflict` saying the request was already processed. Simultaneous calls with one key run the handler once.
4. Runs reads in a read-only transaction and writes in a read-write one.
5. Rolls the whole write back if the handler returns an error or throws.
6. Commits one `action_log` row, the `change_log` rows, any `event_log` rows, the runs it started in `workflow_runs`, and the idempotency key with the write.
7. Records failed and forbidden writes in `action_log` after the rollback. Rejected input is not recorded. Reads are recorded only with `auditRead`. The action log only ever holds validated input, without undeclared fields.

Handlers write through `Db`, which logs every inserted, updated, and deleted row itself. A table needs a primary key to be written this way, and updates and deletes need a `where`.

### Rate limits

- One person may make 300 calls a minute, over HTTP, MCP and chat together. `src/rate-limit.ts` sets that default. A call with nobody signed in counts for its IP address instead.
- `rateLimit: { calls: 5, seconds: 60 }` gives an action a limit of its own, counted apart from the default. `rateLimit: false` gives it none.
- One call too many is `rate_limited`: a 429 with a `Retry-After` header over HTTP and chat, and an error result over MCP. `details.retryAfter` has the seconds. It is not written to `action_log`, so a flood does not fill it, but it has its line in the server's log.
- The runner counts, right after finding out whether someone is signed in and before it follows a secret link, so guessing at links is limited too. Webhooks, workflows and schedules are not counted.
- The counts are in `defect.rate_limits`, so all servers share them. A period starts with the first call, and the count starts again when it is over. If counting fails, the error is reported and the call goes ahead.
- better-auth limits its own routes under `/api/auth` by address: 100 calls in 10 seconds for each route, and 3 for signing in or up. Its counts are in `auth.rate_limit`.

**Behind a proxy, set `TRUSTED_PROXIES`** to its addresses or networks, comma separated, such as `10.0.0.0/8`. Anyone can send an `x-forwarded-for` header, so the server only believes one that comes from there, and takes the last address in it that is not a trusted proxy. The proxy must add the caller's address to the header. Without the setting, everyone behind the proxy counts as one address, and the server logs a warning the first time it ignores the header. An IPv6 address counts as its whole /64 network.

### Redaction

- An action's `redact` list replaces those top-level input and output fields with `"[redacted]"` in `action_log` and in the response stored for its idempotency key. A replay of that key returns the redacted response, so a value such as a token is only ever returned once.
- A table wrapped in `sensitive(table, ["column"])` (from `core/sensitive.ts`) has those columns replaced with `"[redacted]"` in `change_log.before` and `after`. The handler still gets the real rows.

Unexpected failures are logged with the request id and reported as `internal`, without details.

### Who and how

Every call names how it arrived (`via`) and, through `action_log.actor_id`, the user accountable for it:

| `via`      | `via_ref`                | `actor_id`                            |
| ---------- | ------------------------ | ------------------------------------- |
| `http`     |                          | the signed-in caller                  |
| `mcp`      |                          | the signed-in caller                  |
| `webhook`  | `<source>:<delivery id>` | nobody                                |
| `workflow` | the run id               | the user whose action started the run |
| `schedule` | the run id               | nobody                                |

`actor_id` is for accountability only. Permissions still come from the caller: a workflow step runs with the workflow's own permissions, whoever started it. `client` is what the caller says it is (`x-defect-client`, set by the generated client as `web /<path>`, or the user agent) and `ip` is the address that rate limits use. Neither is ever used for permissions. `trace_id` is filled when the `otel` feature is exporting traces. Every row also records `ok`, `error_code` and `duration_ms`.

### Platform tables

Defect's tables live in the `defect` Postgres schema and better-auth's (`user`, `session`, `account`, `verification`) in `auth`. App tables stay in `public`; the first migration pins the database's `search_path` to `public`, so a role named `defect` still creates them there. Only the runner writes `defect.*`: `Db` refuses writes to `defect` and `auth` tables. Apps read the logs through core helpers.

| Table                      | Holds                                                                                                                                                                                                       |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `defect.action_log`        | One row per recorded call: action, kind, `actor_id`, `via`, `via_ref`, `client`, `ip`, `trace_id`, redacted input and result, `ok`, `error_code`, `duration_ms`, idempotency key, request id                |
| `defect.change_log`        | One row per changed record: `record_table`, `record_id`, `op`, `before` and `after`, linked to its `action_log` row                                                                                         |
| `defect.event_log`         | Events an action emitted, numbered in order by `seq`. Nothing consumes them yet                                                                                                                             |
| `defect.error_log`         | One row per unexpected error: `source` (action, workflow_step, integration, webhook, schedule, process), `source_ref`, `request_id`, `trace_id`, `fingerprint`, `error_type`, `message`, `stack`, `context` |
| `defect.error_groups`      | A view of `error_log` with one row per fingerprint: count, first and last seen, the latest message                                                                                                          |
| `defect.workflow_runs`     | Each workflow run an action started, and the user it acts for                                                                                                                                               |
| `defect.idempotency_keys`  | Key space, action, key, input hash, and the redacted response. Kept 30 days by default                                                                                                                      |
| `defect.rate_limits`       | Calls counted for the rate limits: who, how many, since when. Kept a day                                                                                                                                    |
| `defect.permission`        | Every permission the actions declare, refreshed when the server starts                                                                                                                                      |
| `defect.role`              | Roles: `name`, `description`, and `managed` for a role whose permissions follow the code                                                                                                                    |
| `defect.role_permission`   | Which role holds which permission                                                                                                                                                                           |
| `defect.user_role`         | Which person holds which role                                                                                                                                                                               |
| `defect.permission_grants` | A permission given to one person directly, for exceptions                                                                                                                                                   |
| `defect.migrations`        | Applied migrations, by path                                                                                                                                                                                 |

Every platform table that records a time calls it `created_at`.

### Migrations

Migrations are SQL files in `db/migrations/`. The server runs the ones a database does not have yet when it starts, each in a transaction of its own.

| Where                      | Whose                          |
| -------------------------- | ------------------------------ |
| `migrations/NNNN_name.sql` | The app's                      |
| `migrations/defect/`       | Defect's                       |
| `migrations/<feature>/`    | Those of a feature with tables |

- Each place is numbered by itself, from `0001` without gaps, so a new migration from Defect never takes a number of the app's. An app made when Defect's first one was among its own starts at `0002`, and keeps the names it has.
- Defect's run first, then the features', then the app's. So the app's may refer to the others, and never the other way round. A feature's may refer to Defect's, but not to another feature's.

### Errors

Unexpected errors go to `defect.error_log` through `reportError` (`core/errors.ts`). It writes with its own connection, after the failing transaction has rolled back, so the report survives. It also writes the error as a JSON log line, which is all that remains when the database itself is failing.

"Defect" with a capital is the name of this framework. Effect uses the same word for an unexpected error, in its API (`catchDefect`) and in its logs ("Defect in entity, restarting"). In code, docs and messages of our own, write "unexpected error".

- **Where errors are captured:** an action that throws or dies (`source: action`); a failing workflow step (`workflow_step`, with `source_ref` `<run>:<step>`; a refusal from an action is not an error); a failing integration call (`integration`, `<name>.<method>`); a webhook source that throws while verifying (`webhook`); the cleanup timer (`schedule`); and anything nothing else caught (`process`).
- **Linking:** an error links to its action call through `request_id`, and to its trace through `trace_id`. There are no foreign keys, because some errors have no action call. Link instead of copying: `context` holds extra detail, such as a vendor status code, never an action's input.
- **Grouping:** `fingerprint` is the error type plus the file and line it was thrown from, and for a failing integration call the method too, so repeats group together in `defect.error_groups`.
- **Scrubbing:** values of an action's `redact` fields, and of sensitive columns written through `Db`, are replaced with `"[redacted]"` in `message`, `stack` and `context`, even when the write itself was what failed.
- **Reading:** `errors.list` is a read action behind the `errors.read` permission, so it is on HTTP and MCP. It returns the groups, or the occurrences of one fingerprint, in pages.

### Reading and keeping the logs

- `recordHistory(table, id)` (from `core/logs.ts`) returns a record's changes, newest first, with the action and user behind each. Call it from a read action, so that action's permission decides who may see the history. Sensitive columns are already redacted.
- `src/retention.ts` sets how many days each log, the error log and the idempotency keys are kept. Every server runs a cleanup timer from `core/logs.ts`, a minute after it starts and then daily, which deletes older rows in batches. A transaction-scoped advisory lock lets one server clean up at a time; the others skip that run. The tables are not partitioned; a high-volume app can partition them itself.
- `scrubPersonalData({ userId, records })` handles an erasure request: that user's `action_log` rows lose input, result, IP, client and the link to them, and `change_log` loses `before` and `after` for the records named.

## 4. Import graph

Allowed direction:

```
surfaces  -> actions -> workflows -> integrations
actions, workflows -> services
actions -> access
surfaces, actions, services, workflows, integrations -> core -> db
actions, services -> db (schema only)
```

Forbidden:

- `actions` importing `integrations`. A write holds a database transaction open, and a remote call cannot be rolled back. Start a workflow and call the vendor from a step.
- `services` importing `actions`, `surfaces`, `integrations` or `workflows`. They run inside an action, so the same reasons hold.
- `actions` or `services` importing the database client. They get the database from the runner.
- `workflows` importing `actions` or `db`. They change data with `actionStep`.
- `surfaces` importing `integrations` or `workflows`
- `core` importing the app
- vendor SDKs, HTTP clients, or `fetch` anywhere but `integrations/`
- `apps/web` importing anything from the API except the generated client
- import cycles

`checks/dependency-cruiser.mjs` and `checks/oxlintrc.json` enforce this.

## 5. Integrations

An integration is a service of the app, declared with `defineIntegration` and called from a workflow step as `Payments.charge(input)`.

```ts
const settings = Config.all({ url: Config.URL("PAYMENTS_URL") });

export const Payments = defineIntegration("payments", settings, {
  charge: method({
    deadline: "5 seconds",
    key: (invoice: Invoice) => `invoice:${invoice.invoiceId}:charge`,
    run: (invoice, { idempotencyKey, settings }) => …,
  }),
});
```

Each call runs through `callPort` as `<name>.<method>`. A method must supply:

- `deadline`, which holds even if the adapter ignores the abort signal
- `key`, a function from the input to an idempotency key built from the business record, such as `invoice:<id>:charge`. A random key defeats the purpose, because a retry would look like a new operation. `run` receives the key to send to the vendor.

A call that times out may still have succeeded. Retries are safe only because they send the same key.

### The vendor call

`run` returns an Effect and makes its requests with Effect's `HttpClient`. For a vendor's SDK, use `attempt((signal) => sdk.charge(…))`.

- **Replies are checked.** Pass each through `HttpClientResponse.filterStatusOk` and `schemaBodyJson(schema)`.
- **Faults** are a failed request, a status or body that did not pass those checks, a rejected `attempt`, and a missed deadline. Callers see `PortFailure` or `DeadlineExceeded`. Each goes to the error log, with the status code if there was one, and the workflow step retries it.
- **Answers** a caller should act on, such as a declined card, are a `Schema.TaggedError` that `run` fails with. They are not reported or retried, and a caller that ignores one does not compile.
- **The trace is passed on** in the `traceparent` and `b3` headers while the `otel` feature is exporting traces.

### Settings and layers

- `settings` is an Effect `Config`. It is read once, when the server starts, and a missing or wrong value stops it with a message that names it. Leave the argument out if there are no settings.
- `Payments.layer` is the real vendor. Merge it into `IntegrationsLive` in `integrations/index.ts`. The server does not compile while an integration that a workflow uses is missing there.
- `Payments.fake({ charge: (input, { idempotencyKey }) => … })` stands in for it in a test, with no HTTP server and no settings. Each function replaces a method's `run`, so the deadline and the key still apply. Calling a method that was left out ends the run with an error that names it.

### Checks

Checks keep vendor calls on this primitive:

- Outside `integrations/`, `fetch` is a lint error and vendor SDKs (`stripe`, `openai`, `axios`, …) are import errors.
- Inside `integrations/`, `check-primitives` fails on `fetch` or any value imported from a package other than `zod` or `effect` unless it is used inside `run` of a `method(...)`. Build SDK clients there too. TanStack AI's adapters are allowed, because the assistant calls the model for as long as an answer takes (§9).
- HTTP routes live in `surfaces/`: `HttpRouter.add`, `route` or `prefixAll` anywhere else fail `check-primitives`.

## 6. Durable workflows

Workflows are the `workflows` feature, off by default: `defect new --with workflows` or `defect add workflows`. Without it the app has no `workflows/` folder, no engine at boot, no replay check, and there is no `startWorkflow`.

Workflows live in `workflows/`. Steps may run again after a crash, so each must be idempotent. Workflow code does not read the clock or a random source outside a step.

Every workflow has this shape:

```ts
defineWorkflow({
  name: "invoice-payout", // stable: saved histories and runs in progress refer to it
  input, // an Effect Schema
  key: (input) => input.invoiceId, // the run's identity, from the business record
  permissions: ["invoices.mark-paid"], // granted to the actions the workflow runs
  schedule: { cron: "0 3 * * *", input: (scheduledAt) => ({ … }) }, // optional, UTC
  handler, // a generator function of the input
});
```

- `startWorkflow(workflow, input)` in an action starts a workflow in the same transaction as the write. If the action rolls back, the workflow never starts. A run with the same `key` never starts twice.
- `key` may be left out only by a workflow that runs on a schedule alone. Its runs are then identified by their input.
- Permissions are declared once, on the workflow. Every action it runs is granted those and no others, with the actor `workflow:<name>`.

### The engine (Effect Workflow)

- `defineWorkflow` builds the Effect `Workflow` with `name` as its tag and `key` as its idempotency key, and a `ClusterCron` for the schedule. `workflowLayers(workflows)` registers them all.
- Side effects run in `step` (a named `Activity` with a schema for its result). Data changes go through `actionStep`, which calls an action with the workflow's permissions and returns its result (typed and checked on replay when given `success`). A step that finished returns its recorded result instead of running again.
- A step can end in three ways, all recorded. It succeeds. It fails with one of the errors listed in `failure`, which is an answer, such as a declined card, and is never retried. Or it keeps meeting faults, such as an outage, and after four retries over about 15 seconds fails with `StepGaveUp`. Then the work may still have happened. An `actionStep` fails with `ActionRefused` when the action says no, for example with `conflict`.
- A workflow must deal with each of these, or it does not compile. Use `Effect.catchTag` to act on one, and `Effect.orDie` where ending the run is right.
- A step name used again in the same run is recorded as `name#2`, `name#3` and so on, so a step or action can be called in a loop. Steps that may run in parallel cannot share a name, because a replay could give one the other's result. The run stops if they do. Name each after its record, such as `charge:${invoiceId}`, or pass `step` to `actionStep`.
- Timers use `DurableClock`. External decisions use `DurableDeferred`.
- State is in Postgres. Any number of servers can run: each one registers in the database and owns a share of the workflows, and when a server stops, the others take over its share.
- Servers reach each other over HTTP on `CLUSTER_HOST:CLUSTER_PORT` (default `127.0.0.1` and a free port). Every request carries `CLUSTER_SECRET`, and the engine refuses any request without it, because a message on that port reaches workflows without going through the action runner.
- On one machine the secret is derived from `BETTER_AUTH_SECRET`. If `CLUSTER_HOST` is anything else, the server will not start without a `CLUSTER_SECRET` of at least 32 characters, the same on every server. A server with a different secret is refused by the others and marked unhealthy.
- The traffic is not encrypted, so across machines keep the port on a private network, or an encrypted one such as WireGuard.
- A server stopped with SIGTERM hands over its runs at once. One that crashes keeps them for up to 10 seconds (`shardLockExpiration`), so a crash recovers in about that long. A workflow started on another server begins within 1 second.
- Steps are matched to the record by name, not position. To change the steps of a deployed workflow, give the new version a new workflow name and leave the old one registered until its runs finish. Renaming or removing a step in place is caught by the replay check.
- `workflows/histories/` holds one JSON file for each path through each workflow shape that has ever been deployed. `quality:fast` replays each one against the current code, from every point where a deploy could interrupt it. `quality:full` checks that scheduled workflows' current steps are saved. Delete a history only when no run of that shape is in progress.

## 7. Surfaces

Surfaces parse the protocol, call the runner, and encode the result.

- `http` exposes each action's route under `/api/v1`, and `GET /openapi.json`, and `/docs` with the `docs` feature. Errors use the matching HTTP status.
- Every surface refuses a body over 1 MB (`MAX_BODY_BYTES`) with `too_large` (413).
- `/docs` loads the Scalar script from a CDN, pinned to one version and checked against its sha384 hash. Upgrading means changing both in `surfaces/docs-page.ts`.
- `mcp` (the `mcp` feature, on by default) is a stateless MCP endpoint at `/mcp`, built on the official server package. Write tools take `idempotencyKey` as an argument. Every call is signed in: see §8.
  - Each tool has hints: `readOnlyHint` for a read, and `idempotentHint` and `destructiveHint` for a write. A client may use them to decide when to ask the person first. They are advice, and permissions still decide.
  - A write is destructive if its route is a `DELETE` or it says `destructive: true`, as cancelling an invoice does.
  - An action with `mcp: "hidden"` is not in the list of tools, and calling it by name is `forbidden`. HTTP and chat still have it. The actions that change members and roles are hidden, so an agent cannot give out access. Delete that line from an action to let agents run it.
- `chat` accepts a message and may only invoke actions.
- `webhooks` accepts only the sources listed in `webhook-sources.ts`. Each verifies its own signature and runs one fixed action, with the delivery id as the idempotency key.

No surface contains a business rule.

### Features

`defect.json` at the app root records the runtime, which is fixed, and the features the app has. `defect` here is short for `npx --allow-git=root github:deagil/defect`, which runs from any folder. `defect features` lists them, and `defect add FEATURE` and `defect remove FEATURE` change them. `defect new --with` and `--without` choose them at creation, through the same code.

| Feature     | Default | What it adds                                                                                                   |
| ----------- | ------- | -------------------------------------------------------------------------------------------------------------- |
| `mcp`       | on      | `surfaces/mcp.ts` and `surfaces/mcp-auth.ts`, their packages, `/mcp`, and the OAuth routes for it              |
| `passkeys`  | off     | Passkey sign-in (`@better-auth/passkey`) and `PASSKEY_ORIGINS`                                                 |
| `email`     | off     | Email through Resend, with password reset, address verification and invitations: see §8. Requires `workflows`  |
| `docs`      | on      | `surfaces/docs-page.ts` and the `/docs` route                                                                  |
| `storage`   | off     | Uploads and downloads with S3 or a service like it: see File storage below. Requires `workflows`               |
| `workflows` | off     | `workflows/`, the engine and its boot step, the replay check, and `startWorkflow`                              |
| `otel`      | off     | OpenTelemetry traces: see Observability below                                                                  |
| `assistant` | off     | A chat beside every page of the app shell that reads and works the page, with Claude: see §9. Requires `shell` |
| `shell`     | off     | A frame for the TanStack Start web app, with its first pages: see §9. Requires `web`                           |
| `web`       | off     | `apps/web` from the TanStack or Next.js template (`--web`), the `dev:web` script, and its skill                |

A feature owns whole files, plus regions of shared files marked like this:

```ts
// defect:feature mcp
import { createMcpApp } from "./surfaces/mcp.js";
// defect:end mcp
```

Removing the feature deletes its files and packages and leaves `// defect:feature mcp (off)` where each region was. Adding it puts the regions back from Defect at those markers. So an app without a feature has none of its files, packages or boot steps. Keep the markers, and keep your own code outside the regions: a region is replaced whole. `defect remove` refuses while code outside the feature still imports its files.

Besides code and packages, a feature can bring:

- **Settings**, in its region of `.env.example`. `defect add` leaves `.env` alone, so copy them over.
- **Actions**, in its regions of `actions/index.ts`. `generated/` follows: `defect add` and `defect remove` run `spec:generate` if the packages are installed, and otherwise say to.
- **Tables**, with a migration folder of its own. Removing the feature removes the folder but no table, so no data is lost. Adding it again uses what is there.
- **A service** in `compose.yaml`, such as a mail catcher, and **a `dev:` script**. `dev` starts both. If `DATABASE_URL` is a Postgres of your own, it starts every service but Postgres.
- **Other features** that it requires. Adding it adds them, and they cannot be removed before it.

### File storage

With the `storage` feature, people upload and download files. The files go straight between the browser and a bucket, by links the server signs, so the 1 MB limit on a request does not apply to them. Any service with S3's API works. `stored_files` has a row for each file.

```ts
const { fileId } = value(await api.call("files.create", { name, contentType: file.type, sizeBytes: file.size }, key));
const { url, headers } = value(await api.call("files.uploadLink", { fileId }));
const sent = await fetch(url, { method: "PUT", headers, body: file });
if (sent.ok) await api.call("files.finish", { fileId }, `${key}:finish`);
```

- **Links** work for 15 minutes, for anyone who has them. They are given by reads, so no log or stored response holds one. An upload link takes a file of the type and size that `files.create` was told, and nothing else, so `STORAGE_MAX_FILE_MB` holds. It can be used again until it expires, even after `files.finish`.
- **A file is visible** to others once its uploader calls `files.finish`. The server takes their word that it was sent.
- **Permissions** are `files.upload`, `files.read` and `files.delete`, each for every file. To let people reach only some, such as the receipts of their own invoices, write an action with the right `access` that calls the `Files` service (`services/files.ts`).
- **Downloads** are saved under the file's own name, and never open as a page.
- **Deleting** hides the file at once. The `file-removal` workflow then removes it from the bucket, and its row last. Every night `file-cleanup` does the same for uploads not finished within a day, and for files the bucket did not remove the first time.
- **In development** `dev` runs `integrations/storage-folder.ts`, which answers as a bucket does and keeps the files in `apps/server/.storage`. Nothing else is needed.
- **Elsewhere** the server does not start without `STORAGE_URL`, `STORAGE_REGION`, `STORAGE_ACCESS_KEY_ID` and `STORAGE_SECRET_ACCESS_KEY`. Keep the bucket private, and give it a CORS rule that lets the web app's address send `PUT` with a `content-type` header.

<!-- defect:multi-tenant -->

Each file belongs to one organisation, and the permissions reach no further. In the bucket its files are under `<org id>/`. Deleting an organisation deletes the rows but not the files, so delete that part of the bucket too.

<!-- defect:end multi-tenant -->

### Updates

`defect update` brings an app up to the latest Defect and keeps the app's own changes. `defect.json` records the `version` the app is up to date with, which is a commit of Defect. The update makes the app twice, with that version and with the latest, and git merges what differs into the app. It needs everything committed, and leaves its changes staged for you to check and commit. `git reset --merge` undoes them until then.

- **Clashes:** where you and Defect changed the same lines, or one deleted what the other changed, it is a git conflict and the summary names the file. A file you both changed in different places is merged and named too.
- **Yours for good:** `README.md` and the sample home page are never updated.
- **A look from `--preset`** is yours too: `components.json`, the stylesheet, `lib/utils.ts` and `components/ui/`. Bring in newer versions of those with shadcn. A style pack is merged like everything else.
- **`package.json`** is merged entry by entry, so only the same entry can clash.
- **`generated/`** is left alone. Run `spec:generate` after.
- **`routeTree.gen.ts`**, the page list of a TanStack app, is left alone too. If pages came or went, the summary tells you to build the web app, which writes it again.
- **`checks/`** is merged, and the lock written again. A check that was changed without `defect lock` still fails.
- **`.env`** is left alone. The summary names new settings.
- **Migrations** from Defect arrive in `migrations/defect/` and the features' folders, and run when the server next starts.

An app with no `version` is compared with past versions, and you confirm the closest or name one with `--from`. When unsure, go for the older: starting too late leaves out fixes without a word. `defect add` refuses an app that is behind, because new code may not fit it. An app made before dstack was renamed to Defect has a `dstack.json`, and every command refuses it.

### Observability

- Every server writes JSON lines, one object each: `time`, `level`, `message` and fields. Info goes to stdout, warnings and errors to stderr. `core/log.ts` writes them; Effect's own logs go through it too.
- Each action call logs one `"action"` line with `action`, `via`, `requestId`, `ok`, `errorCode` and `durationMs`, never its input or output, so redacted fields cannot leak into logs.
- Tracing is the `otel` feature. With it, and only when `OTEL_EXPORTER_OTLP_ENDPOINT` is set, the server loads OpenTelemetry and exports over OTLP: a span per action run (`action <name>`), its SQL statements beneath it (text only, never values), and a span per integration call. The workflow engine's spans are exported with the rest. `action_log.trace_id` links a row to its trace. Without the feature the app has no OpenTelemetry package at all.

## 8. Auth

`better-auth` owns sessions. Session actions read the actor from the cookie, or from `Authorization: Bearer <session token>`.

- The server does not start without `BETTER_AUTH_SECRET`, unless `DEFECT_ENV=development`, which uses a temporary one.
- `DEFECT_TEST_AUTH=1` lets the `x-defect-actor` header choose the user. It is refused outside development.

<!-- defect:multi-tenant -->

- Signing up grants nothing. A person can run a session action only once they hold its permission, through a role or a direct grant.

<!-- defect:end multi-tenant -->
<!-- defect:single-tenant -->

- Signing up grants nothing, unless `src/roles.ts` marks a role `givenOnSignUp: true`. Then every new person holds it at once, before their address is verified, so give it only what a stranger may do, or refuse sign-in until they verify. People who already have accounts do not get it. A role that holds every permission cannot be given this way.

<!-- defect:end single-tenant -->

### Roles

Actions declare permissions. Roles hold permissions, and people hold roles. Everything is in the database, so admins change roles without a deploy.

- When the server starts, `syncAccess` (`core/access.ts`) refreshes `defect.permission` from the actions, in one transaction that other instances wait for. A permission no action declares any more is dropped, unless a role or a direct grant still holds it: then the server does not start, and the error names each holder. Remove it from them, or declare it again.
- `src/roles.ts` lists the roles the app starts with: `admin`, `member` and `auditor`. Missing ones are created at start. `admin` is managed: it holds every declared permission, follows the code, and cannot be edited. The others start with the listed permissions and are then the admins' to change.
- Roles change only through the `roles.list`, `roles.save`, `roles.assign` and `roles.unassign` actions, so every change is in `action_log` and `change_log`. Nobody can grant a permission they do not hold: `roles.save` with one, or `roles.assign` or `roles.unassign` of a role holding one, is `forbidden`. The last holder of `admin` cannot lose it.
- Direct grants in `defect.permission_grants` are for exceptions, written by hand. Roles are the usual way.
- Action handlers cannot write the `defect` or `auth` schemas, except the four tables above, for the roles actions.
- The auth tables live in the `auth` schema of `migrations/defect/0001_init.sql`, including those for passkeys and OAuth, so adding or removing either feature needs no migration.

<!-- defect:single-tenant -->

To make the first admin, sign up, then run the `grant` script (`pnpm grant you@example.com [role]`), or set `ADMIN_EMAIL`, start the server and unset it. Both give the role only to someone who has already signed up.

<!-- defect:end single-tenant -->

<!-- defect:multi-tenant -->

### Organisations

This app is multi-tenant, chosen when it was made with `defect new --multi-tenant` and fixed since. Many organisations share one database, and none ever sees another's rows. In code the name is always `org` and `org_id`. What users read (organisation, workspace, team) is up to the web app.

**Every row has an owner.** Each app table has a required `org_id`, and each unique constraint includes it. `quality:fast` fails otherwise (`checks/scripts/check-tenancy.ts`). A new table starts like this:

```ts
orgId: text("org_id").notNull().references(() => organisation.id, { onDelete: "cascade" }),
```

**`Db` and `ReadDb` are limited to the caller's organisation** (`core/tenancy.ts`), so a handler never mentions `org_id`:

- Every query, join, update and delete gets the `org_id` filter. Every insert gets the id. Naming another organisation, or moving a row to one, throws.
- `user` shows only the organisation's members, and `organisation` only itself. A table without `org_id`, such as `auth.session`, cannot be read at all.
- `rightJoin`, `fullJoin`, `crossJoin` and lateral joins throw, because their rows cannot be limited. Use `innerJoin` or `leftJoin`.
- A raw `` sql`...` `` fragment is not looked into. Do not put a subquery in one: build it with `Db`.
- A foreign key only checks that the row exists. When an id comes from the input, read that row through `Db` before pointing at it.

**Postgres holds a second lock** (`core/org-guard.ts`). If something gets past `Db`, such as a table named in raw SQL, row policies still keep other organisations' rows out of an action.

- When the server starts, it gives each app table with an `org_id` a policy, and makes the role `defect_org`, which the policies apply to. A new table is covered from the next start.
- Each action's transaction runs in that role, with its organisation set. The rest of the server uses the database's own user and is not limited: migrations, sign-in, workflows and cleanup.
- The database user must be allowed to create roles. If not, the server starts anyway and logs a warning with the two statements an administrator can run to turn the lock on.
- It is about organisations only. Access rules for records and fields stay in the code, because a row policy cannot hide a field.

**Which organisation a call acts in** is decided by the surface and checked against `auth.member` every time: the `x-defect-org` header (an id), then the session's active organisation (`POST /api/auth/organization/set-active`), then the only one the person belongs to. With none, a session action is `forbidden`. An MCP client signed in with OAuth has no session, so someone in several organisations sets the header in the client. Handlers read it as `ctx.orgId`. A public action has no organisation and cannot use an organisation's tables.

**Calls the server makes itself:**

- A webhook source says which organisation a verified delivery is for, with `orgId`.
- A workflow started by an action stays in that action's organisation, and two organisations with the same `key` get a run each.
- A scheduled workflow acts for no organisation until it names one. Go through `yield* orgIds` and pass `orgId` to `actionStep`.

**Members and roles.** better-auth's organization plugin holds organisations, members, invitations and the active organisation. Anyone signed in can create an organisation, and becomes its `admin`. After that, membership changes only through actions, which check permissions and log: `org.invite`, `org.removeMember` and `org.setRole`. better-auth's own routes for these are closed, and its `member.role` is unused. The person invited accepts with `POST /api/auth/organization/accept-invitation`, signed in with the invited address, and gets the role in the invitation. With the `email` feature they are sent a link. Without it, `org.invite` returns the invitation id for the inviter to pass on. Leaving takes away every role and grant.

Roles, direct grants, idempotency keys and all four logs are kept per organisation. An error outside any organisation has no `org_id`, and only operators with database access see it. For an organisation that has lost its admins, run `pnpm grant you@example.com <slug> [role]`.

<!-- defect:end multi-tenant -->

### MCP sign-in

`/mcp` refuses a call with no actor: 401 with `WWW-Authenticate: Bearer resource_metadata="<origin>/.well-known/oauth-protected-resource/mcp"`. A standard MCP client follows it:

1. It reads the protected-resource metadata (RFC 9728), then the authorization server's metadata at `/.well-known/oauth-authorization-server` (RFC 8414).
2. It registers itself (dynamic client registration). A desktop client registers as `native` with a loopback redirect.
3. The person signs in at `/oauth/sign-in` and approves the client at `/oauth/consent`. With PKCE, the client exchanges the code for a JWT access token whose audience is `<origin>/mcp`.
4. It calls `/mcp` with `Authorization: Bearer <access token>`. The server checks the signature, issuer and audience and runs the action as the token's subject, with that person's grants. The token adds no permission of its own.

`/mcp` also takes a session cookie or session bearer token, which scripts and tests use. `surfaces/mcp-auth.ts` holds the metadata routes, the two pages and `resolveMcpActor`. The pages are plain HTML, to be replaced by the web app's own.

### Email

The `email` feature sends email through Resend, and turns on what needs it. Asking for each goes to better-auth's own routes:

| What                 | Asked for with                                          | The link opens                                                   |
| -------------------- | ------------------------------------------------------- | ---------------------------------------------------------------- |
| Sign-in code         | `POST /api/auth/email-otp/send-verification-otp`        | No link: the six digits go to `POST /api/auth/sign-in/email-otp` |
| Password reset       | `POST /api/auth/request-password-reset`                 | The web app's `/reset-password#token=…`                          |
| Address verification | Signing up, or `POST /api/auth/send-verification-email` | `/api/auth/verify-email`, which sends the person on to the app   |

<!-- defect:multi-tenant -->

An invitation is sent by the `org.invite` action, and its link opens the web app's `/accept-invitation#id=…`. Accepting it needs a verified address, because the invitation's id is in the logs.

<!-- defect:end multi-tenant -->

- **The app makes the pages that links open.** `/reset-password` reads `token` from `location.hash` and posts it with `newPassword` to `/api/auth/reset-password`. The paths are in `emails/templates.ts`, and `redirectTo` is not used. What is after the `#` is never sent to a server, so it is in no log on the way.
- **A reset signs the person out everywhere**, and its link works once, for an hour.
- **One address gets at most five of each in an hour**, and ten sign-in codes, whoever asks (`auth-email.ts`). Past that nothing is sent, and the answer is the same.
- **A sign-in code** works once, for five minutes, and can be tried three times. It proves the address, so a new one gets an account, and a password that was set before the address was verified stops working. To let in only people who have an account, set `disableSignUp` in `auth.ts`.
- **Someone who only uses codes has no password**, so they cannot use the plain page at `/oauth/sign-in`. If they sign in to the web app first, an MCP client goes straight to asking for consent.
- **Verifying is not required to sign in.** Add `requireEmailVerification: true` in `auth.ts` to change that. People who signed up before then have to verify too.
- **How emails look** is in `emails/layout.ts`, and what they say in `emails/templates.ts`.

An email of the app's own is sent from an action, and only if the action commits:

```ts
yield * queueEmail(`invoice:${invoiceId}:reminder`, { to, ...invoiceReminder({ site, invoiceId }) });
```

- The first argument says which email it is, from the business record. The same one is never sent twice. It is stored and logged, so it holds no secret.
- Each email is a run of the `send-email` workflow. It is tried again for about six minutes. Every try has the same idempotency key, so one whose answer was lost is not sent again.
- A workflow's input is stored, so the email in it is sealed with a key made from `BETTER_AUTH_SECRET` (`core/outbox.ts`). After changing that secret, emails still waiting are not sent.
- An email the provider refuses, or never takes, is logged as `an email was not sent`, with its id and no address.

With `DEFECT_ENV=development`, email goes to Mailpit, at the address in `.env.example`, or to the log if `MAILPIT_URL` is not set. Anywhere else the server does not start without `RESEND_API_KEY` and `EMAIL_FROM`. In tests, `tests/support/email-provider.ts` stands in for Resend: `linkFor(address, subject)` waits for an email and gives the link in it.

### Passkeys

With the `passkeys` feature a signed-in person adds a passkey, and can then sign in with it alone. The relying party is the host of `BETTER_AUTH_URL`. Another origin that offers passkeys, such as a web app on its own domain, goes in `PASSKEY_ORIGINS`. `tests/support/webauthn.ts` is a software authenticator, so the tests need no browser.

## 9. Web

`apps/web` is standard React.

- `--web tanstack`: TanStack Start, for apps people sign in to, public sites, and both in one. The app shell and the assistant need it.
- `--web next`: Next.js, if you prefer it.
- `--web-only`: only `apps/web`, with no server, database, sign-in or features, and none of the checks that are about them. `defect.json` records it as `webOnly`, and it is fixed like the runtime. Such an app has a shorter version of this file, and what follows about the server does not hold for it.
- It starts as `shadcn init --preset b27Gcu70 --base ui-sdk --pointer` makes it: the theme, light and dark, and the button. Run `shadcn add dialog` in `apps/web` for more. The colours are in its one CSS file, and dark ones apply inside an element with the class `dark`.
- Files in `components/ui` are yours to change. The unused code check leaves them alone, since shadcn copies in more parts than a page uses. A few lint rules that shadcn's own code breaks are off there too, listed at the end of `checks/oxlintrc.json`.
- `defect new --preset CODE` gives it another look from [shadcn/create](https://ui.shadcn.com/create): style, colours, fonts, icons and corners. `CODE` is a preset code from that page, or the name of a style, such as `nova`. It installs the app's packages, because shadcn needs them, and `defect.json` records the code.
- An app can have a style pack instead: a theme and its own versions of some files in `components/ui`. `defect.json` records it as `style`, so features added later come in the same style. Everything in it is yours to change, and `shadcn add` still works: what it brings takes the pack's colours, corners and font. Packs are offered only when Defect runs from a copy of its repository.
- `@ui-sdk/react` registers WebMCP tools in the browser.
- TanStack Query calls the generated typed client through `api` in `lib/api.ts`. The unused code check leaves that file alone, so a web app whose pages call no action yet still passes.
- Anything done in steps, such as signing in, onboarding or a long form, is a `Flow`. See below.
- `/sign-in` signs people in and up, in `components/sign-in.tsx`. `/sign-in?next=/invoices` goes on to that page afterwards, and never to another site. Put what is in `next` through `encodeURIComponent`.
- `authClient` in `lib/auth.ts` is better-auth's client: signing out, and who is signed in.
- `dev` runs `scripts/dev.ts`: it starts the services in `compose.yaml`, then every `dev:` script in the root `package.json` at once. A feature that needs a service or a program adds it there. If `DATABASE_URL` is not the Postgres in `compose.yaml`, no service is started. `dev:web` alone starts only the web app, without Docker, for pages that need no data.
- The browser uses one origin, the web app's: port 3000 in development, with the server behind it on 3001. The dev server passes on `/api`, `/mcp`, `/oauth`, `/.well-known`, `/docs` and `/openapi.json`. In production the web app passes on the same ones, as below. With TanStack Start they are listed in `apps/web/passed-on.json`, for both.

### Pages that arrive with their data

For pages that strangers, search engines and link previews read. With TanStack Start, `api` works in a route's `loader`, which runs on the web app's server for the first page and in the browser after that:

```tsx
const post = (id: string) =>
  queryOptions({ queryKey: ["posts", id], queryFn: () => api.call("posts.get", { postId: id }) });

export const Route = createFileRoute("/posts/$id")({
  loader: async ({ context, params }) => {
    const result = await context.queryClient.ensureQueryData(post(params.id));
    if (!result.ok && result.error.code === "not_found") throw notFound(); // Answers with a 404.
    return { title: result.ok ? result.value.title : "Post" };
  },
  head: ({ loaderData }) => ({ meta: [{ title: loaderData?.title }] }),
  component: Post,
});

function Post() {
  const { data } = useQuery(post(Route.useParams().id));
```

- **It calls as the visitor**, with their cookie and address, so access rules and rate limits are theirs. A `public` action also knows who is signed in, if anyone is.
- **The browser gets the data with the page** and does not ask again. After five seconds it counts as old, and TanStack Query fetches it anew when it is next needed. `staleTime` in `src/router.tsx` sets that.
- **`ensureQueryData` or `prefetchQuery`:** if the API cannot be reached, the first shows the route's error, and the second sends the page without the data, which the browser then asks for.
- **Only read in a loader.** It runs again when someone comes back, and when a link is preloaded.
- **`authClient` works in the browser only**, and so does `useSession` of the shell. The pages in `_app/` get their data there. Pages for everyone go outside `_app/`.
- **No cache on the way keeps a page**, since it can hold what only one person may see. For a page that is the same for everyone, set `cache-control` with the route's `headers`.

With Next.js, `api` works in the browser only.

### Running it in production

An app is two images, one for each folder in `apps/`. Build both from the app's root:

```sh
docker build --file apps/server/Dockerfile .
docker build --file apps/web/Dockerfile .    # Next.js also needs --build-arg API_URL=http://...
```

- **Only the web app is public.** It sends the pages and files, and passes `/api`, `/mcp` and the other paths above on to the server, which needs no public address. Everything is then on one address, as in development.
- **The web app needs `API_URL`**, the server's address on the private network, such as `http://server.internal:3001`. TanStack Start reads it when it starts. Next.js writes it into the build.
- **The server needs** `DATABASE_URL`, `BETTER_AUTH_SECRET`, and `BETTER_AUTH_URL`: the address people open, or signing in is refused. Leave `DEFECT_ENV` unset. Then every setting that a feature needs must be there, such as those for email, and the server does not start without them. `.env.example` describes each.
- **Set `TRUSTED_PROXIES` on the server** to the private network the web app calls from, and to the host's own proxy in front of it. Without it, all visitors share one address and one rate limit, for the calls that pages make too. Never use a range that strangers can call the server from.
- **`HOST`**: the server listens on IPv4. Set `HOST=::` where the private network has only IPv6.
- **Tables** are made and changed when the server starts. Several servers can start at once: one does the work and the others wait.
- **The server has to stay on.** Workflows and schedules run in it, so a host that stops it between requests does not suit it.
- Secrets are never in an image: `.dockerignore` leaves out every `.env`.
- Large media belongs in storage. The web app keeps its built files in memory.

### The app shell

With the `shell` feature (`defect new --web tanstack --with shell`), the web app starts with a frame and its first pages in place of one empty page. It works with TanStack Start only.

- **Navigation** comes from one list, `src/shell/app.ts`: a sidebar that can be resized and folded, tabs at the bottom of a phone, search with Ctrl or ⌘ K, and breadcrumbs from the routes. Page titles, a page's buttons, dialogs and details panels have one component each, which suits itself to the screen.
- **Pages** in `src/routes/_app/` are for people who are signed in. It comes with home, settings, account and commands. `/sign-in` is outside the frame.

<!-- defect:multi-tenant -->

- **People** are on the members page, which invites them, changes their role and removes them. `/accept-invitation` is the page that an invitation's link opens.

<!-- defect:end multi-tenant -->

- **The look** is the theme in `src/styles.css`, as everywhere in the web app, and `--preset` changes it. The person chooses light, dark or their device's.
- **Commands** (`src/shell/commands.ts`) are what the app can be told to do, by name: open a page, change the theme, open a form filled in. Clicks, search and agents run the same ones, and Settings, Commands lists each run. An agent in the browser gets them as the WebMCP tools `list_commands` and `run_command`, beside the tools of `@ui-sdk/react`. A command with `confirm` waits for the person when an agent runs it. Commands grant nothing: the API's access rules hold as before.
- **The gallery** at `/dev/gallery` is for judging and tuning the look: a wall of cards, forms and pages, and every component in `components/ui` with its states and their code. With the assistant, a third tab has the parts of the chat, and how it points at the page. "Phone" puts the same page beside it at a phone's width. Its Tune panel changes the theme's colours, corners and spacing on those pages, and copies the finished `styles.css`. It is there in development only, and a build leaves out its code.
- The `app-shell` skill says how to add pages, places and commands. Adding the feature to an app that has changed its home page moves that page into the frame.

### The assistant

With the `assistant` feature (`--with assistant`, which brings the shell), a chat stands beside every page. Ctrl or ⌘ J opens it. It answers from the page and the app's data, and does what the person asks: opens pages, fills in forms, runs commands and actions.

- **It acts as the person**, so it can do nothing they cannot. The actions that are tools (§3) run on the server, as if the person had called them. The page tools of `@ui-sdk/react` and the shell's commands run in the person's browser.
- **It goes on without the browser.** The server does the work and keeps the conversation, one for each person, so it goes on when the tab is closed and is the same on every device. Two things wait for the person: a yes or no, which any device can give, and a step on the page. Those are done by the tab that asked. When it is gone, another tab offers to continue there.
- **It does not survive its server.** A deploy or a crash cuts off what it was doing, and the conversation says so. Nothing is done again by itself.
- **It asks first** before it runs an action that writes, runs a command with `confirm`, submits a form, or presses a button marked `data-agent-confirm`. Mark each button outside a form that saves, sends or removes: any other is pressed without asking. Values it filled in can be undone together.
- **It is built on [TanStack AI](https://tanstack.com/ai)** with its Effect package: `chat` runs the loop on the server and `ChatClient` follows it in the browser. `core/assistant-chats.ts` is where TanStack AI keeps its chats in Postgres, checked by TanStack AI's own tests. `core/assistant-runs.ts` keeps an answer going and logs it, so that any browser can follow it from any server.
- **The model** is behind one file, `src/integrations/assistant-model.ts`, and is Claude to start with. With `AI_GATEWAY_API_KEY`, requests go through [Vercel AI Gateway](https://vercel.com/docs/ai-gateway), and `ASSISTANT_MODEL` picks any of its models that can use tools. With `ANTHROPIC_API_KEY` they go to Anthropic. If both are set, the gateway is used. To use another provider directly, give `AssistantModel` a layer with another of TanStack AI's adapters. The keys stay on the server. Without one the assistant says so, and the rest of the app works. The model gets what the person writes, the text of the pages it reads and the results of actions. All of that stays in the app's database too, until the person starts a new conversation.
- **`POST /api/assistant`** takes a message or an answer and streams what the assistant says, as TanStack AI's events. `GET` gives the conversation. Both need a session. Each person has 300 steps of the model an hour, and an answer has at most 40.
- **It can point.** Asked where something is or how a page works, it puts a ring and a note on that part of the page. Several in a row are a tour, which the person steps through.
- **It shows its work in words**, on one line that opens to a timeline. An action's step opens to what it was asked and what came back, as names and values, and so does the question before a write. Nobody sees JSON or the names of tools. The look is in `steps.tsx`, `step-icon.tsx` and `avatar.tsx`, which a style pack can bring its own of.
- **It points at the page**: at any ui-sdk part, link, card, table or heading. Name a part with `data-spot="invite"` to use it in a tour of your own, with `startTour` from `point.tsx`.
- `src/assistant/cards.tsx` has cards for what your actions have to show: a question with answers, a plan, records, a receipt, a file and a service to connect. The assistant answers in text until you use them.
- `data-agent-hidden` keeps part of a page from it. The `assistant` skill has the rest.

The web package does not import backend internals.

### Stepped flows

`components/flow` asks questions one at a time. It is adapted from [onboarding-kit](https://github.com/addisonk/onboarding-kit), so questions are written the way they are there:

```tsx
const questions: QuestionConfig<Answers>[] = [
  { id: "role", type: "radio", title: "What is your role?", options: [{ value: "engineer", label: "Engineer" }] },
  { id: "team", type: "text", title: "Which team?", condition: (answers) => answers.role === "engineer" },
];

<Flow
  label="Onboarding"
  questions={questions}
  attributes={answers}
  onAttributeChange={setAnswers}
  onComplete={(answers) => save(answers)}
/>;
```

- **Types of question:** `text`, `email`, `password`, `otp` (a code that was sent), `number`, `textarea`, `radio`, `boolean`, `card-checkbox`, `slider`, `rating`, and `info`, which only shows its text. `types.ts` describes every setting. For a new type, add a control to `question.tsx`, and what code may answer to `readAnswer` in `steps.ts`.
- **Work between steps** goes in a question's `onContinue`, such as sending a code or checking one. It returns a message to stay there and show it, or answers to add, which later questions can use in `condition`.
- **`oneWay`** is for a question whose answer is used up, as a code is. Back does not return to it.
- **In a dialog or on part of a page**, use `layout="inline"`.
- **Code can drive it.** `ref` gives a `FlowHandle`, with `read`, `answer`, `next`, `skip` and `back`. Agents see the same steps through WebMCP. A password or a code reads `[redacted]`. To leave the whole flow to the person, put `data-agent-confirm` on an element around it.

## 10. Quality pipeline

`checks/scripts/quality.ts` is the gate. Hooks, CI, and people all run that file.

| Gate           | Runs                                                                                                                                                                         | Where                              |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------- |
| `quality:fast` | format, structure, locked checks, determinism, migrations, contracts, imports, unused code, lint, types, unit tests, saved workflow histories, Effect diagnostics, web types | pre-push and CI. Needs no database |
| `quality:full` | all of the above, then `tsc` as a reference type check, integration tests against real Postgres, and the web build                                                           | CI                                 |

The files in `checks/` are copied from Defect and locked: `checks/lock.json` holds their SHA-256 fingerprints, and the `locked checks` step fails if one is changed, removed, or added. `defect lock` records a deliberate change.

Budgets: under 9 seconds for `quality:fast` on a developer machine, and a median under 2 minutes for a pull request.

Formatting uses oxfmt on Node and `bun fmt` on Bun. Both read `.oxfmtrc.json` and `.prettierignore` at the app root and produce the same output, so the runtime can change without reformatting. The pre-commit hook formats staged files.

Integration tests boot the real server in its own process. Each test file creates and drops its own database.

Generated apps gate the `required` CI job on two jobs, `quality:fast` and `quality:full`. The `defect` repository itself gates `required` on three jobs: `repository`, `example`, and `generated-app`. Make `required` the required check on `main`.

## 11. Runtime

- `--runtime node`: pnpm, `tsx`, Vitest, `node:http`. CI uses Node 26.
- `--runtime bun`: Bun installs, runs, and tests the app, with `Bun.serve`.

Type checking uses the fastest native checker for the runtime: `bun check` on Bun and tsrs on Node. Both are ports of the TypeScript 7 checker, so they report the same errors. `quality:full` also runs `tsc` as a reference and fails if it disagrees. Oxlint is the linter on both runtimes, so the lint rules are one set.

The server listens on IPv4 by default. Set `HOST` to change that. On SIGTERM it finishes requests, then workflow steps, then closes the database.

## 12. Conformance

A revision conforms when `quality:full` passes. That covers:

- `generated/` matches a fresh projection
- the import graph holds
- writes, their action log row, and their change log commit or roll back together
- outbound calls carry deadlines and idempotency keys
- every saved workflow history replays on the current code
