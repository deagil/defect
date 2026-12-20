---
name: dstack-core
description: Add or change a dstack action, keep the runner as the only entry, and regenerate projected artifacts.
---

# dstack core

Use this skill when adding a business read or write, changing audit behavior, or regenerating `generated/`.

## Steps

1. Read `SPEC.md` sections 2, 3, and 4.
2. Add or edit `packages/api/src/actions/<resource>.<verb>.ts`.
3. Export the action from `packages/api/src/actions/index.ts`.
4. Keep the handler free of HTTP, MCP, and vendor SDK imports.
5. For writes, record every insert, update, or delete through the runner context so `record_changes` stays complete.
6. Run the spec generator. Do not edit `generated/` by hand.
7. Run `quality:fast`.

## Action shape

- `name`: stable dotted name
- `kind`: `read` or `write`
- `auth`: `public` or `session`
- input and output schemas
- `events`: names the action may emit
- `handler`: returns a result union

## Do not

- Call a handler from a surface without the runner
- Write audit rows from a surface
- Import `stripe`, `resend`, or a model SDK outside `integrations/`
