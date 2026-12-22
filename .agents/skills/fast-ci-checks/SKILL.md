---
name: fast-ci-checks
description: Run and repair the dstack quality:fast and quality:full gates without weakening checks.
---

# Fast CI checks

Use this skill when a hook, local gate, or CI job fails.

## Gates

Both run `checks/scripts/quality.ts`, which prints the output of each check that fails.

- `quality:fast`: under 9 seconds, no database
- `quality:full`: adds integration tests against Postgres, and the web build

## Repair order

1. Read the failing check. Do not rerun blindly.
2. `format`: run `pnpm format` (or `bun fmt .`). Do not change `.oxfmtrc.json` to make a diff go away.
3. `contracts`: run `spec:generate`, and read the diff to confirm the API change is intended.
4. `imports`: move the code. The rule's comment says where. Do not add an exception.
5. `migrations`: add a new numbered SQL file, outside the folders. Do not edit one that has been applied.
6. `unit tests`, on a workflow history: a run in progress would break. Leave the workflow as it was, and make the change in a copy under a new name. Do not edit the history.
7. `unused code`: delete it, or use it.
8. `primitives`: move a vendor call or SDK use into `run` of a `defineIntegration` method, or a route into a surface in `surfaces/`. The message names the line.
9. `locked checks`: a file in `checks/` was edited. Undo it and fix the code the check flagged. Never run `dstack lock` to make this pass.

## Do not

- Skip hooks
- Retry, or raise a timeout, to hide a failure
- Make a required check optional
