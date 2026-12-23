---
name: defect-core
description: Add or change a Defect action, keep the runner as the only entry, and regenerate projected artifacts.
---

# Defect core

Use this skill when adding a business read or write, changing what the action log records, or regenerating `generated/`.

## Steps

1. Read `docs/SPEC.md` sections 2, 3, and 4.
2. Add or edit `apps/server/src/actions/<resource>.<verb>.ts`, using `defineAction`.
3. Add the action to `apps/server/src/actions/index.ts`.
4. Run `spec:generate`. Do not edit `generated/` by hand.
5. Test it through the runner or the running server, including who may not call it.
6. Run `quality:fast`, then `quality:full`.

## Choosing the parts

- `kind: "read"` runs in a read-only transaction, so a write inside it fails.
- `http` is the route under `/api/v1`. A read is a `GET`. Use the plural of the record, then its id: `GET /invoices`, `PATCH /invoices/:invoiceId`.
- `access` says who may run it. If the action is about one record, use a rule from `access/`, such as `invoiceAccess.edit("invoiceId")`, and `invoiceAccess.list` for a list. Otherwise use `permission("…")`, a new one unless the action really is the same privilege.
- Set `destructive: true` on a write that deletes or undoes something and has no `DELETE` route. Set `mcp: "hidden"` on administration that an agent should not do, such as members, secrets and billing.
- `label` is what a person reads while the assistant runs it, and after: `{ running: "Approving an invoice", done: "Approved an invoice" }`. Without one, `spec:generate` fails for any action that agents can run.
- A list takes `...pageInput` and returns `...pageOutput` (`core/paging.ts`). Read it with `invoiceAccess.page({ ...page, where, by: descending(invoices.createdAt, invoices.id) })`, or with `paged` for a table without access rules. Never use an offset, and end `by` with the id (SPEC section 2, Lists).
- A read over 100 KB is refused. Return less, or add an input that narrows it, before raising `maxResultBytes`.
- For a link in an email that works without signing in, use `byLink` (SPEC section 2). Never put a secret in an input.
- Never filter by hand for what the caller may see. `Db` and `ReadDb` do it for every table with rules. If some fields are hidden from some people, read the table with `select` of its rules, and make those fields `Schema.optionalKey` in the output.
- List secrets and personal data in `redact`. The idempotency table still stores the full response, so do not return secrets.
- In a session action, `yield* CurrentActor` gives the caller. The runner refuses callers without an id, so do not check it.
- Show a record's history with `recordHistory(table, id)` from `core/logs.ts`, inside a read action whose `access` covers the record. Never query `defect.*` directly.
- Lock with `.for("update")` before a decision that depends on current state. Two callers can otherwise both pass the check.
- List each expected failure in `errors`. Use `notFound("Thing", id)` for a missing record, so every action words it the same way, and an error class of the app's own where a caller would act on the reason (SPEC section 2).

## Do not

- Call a handler without the runner
- Call a vendor from an action
- Change data from a workflow or surface without an action
