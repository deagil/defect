---
name: dstack-core
description: Add or change a dstack action, keep the runner as the only entry, and regenerate projected artifacts.
---

# dstack core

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
- `auth: "session"` needs a `permission`. Use a new one unless the action really is the same privilege.
- List secrets and personal data in `redact`. The idempotency table still stores the full response, so do not return secrets.
- In a session action, `yield* CurrentActor` gives the caller. The runner refuses callers without an id, so do not check it.
- Show a record's history with `recordHistory(table, id)` from `core/logs.ts`, inside a read action with its own permission. Never query `dstack.*` directly.
- Lock with `.for("update")` before a decision that depends on current state. Two callers can otherwise both pass the check.
- List each expected failure in `errors`. Use `notFound("Thing", id)` for a missing record, so every action words it the same way, and an error class of the app's own where a caller would act on the reason (SPEC section 2).

## Do not

- Call a handler without the runner
- Call a vendor from an action
- Change data from a workflow or surface without an action
