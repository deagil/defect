---
name: dstack-core
description: Add or change a dstack action, keep the runner as the only entry, and regenerate projected artifacts.
---

# dstack core

Use this skill when adding a business read or write, changing audit behavior, or regenerating `generated/`.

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
- Lock with `.for("update")` before a decision that depends on current state. Two callers can otherwise both pass the check.
- Return `notFound("Invoice", id)` or `conflict(message)` (yield them on effect) for the common failures, so every action words them the same way.
- In a session action `ctx.actorId` is already a string. Do not check it again.

## Do not

- Call a handler without the runner
- Call a vendor from an action
- Change data from a workflow or surface without an action
