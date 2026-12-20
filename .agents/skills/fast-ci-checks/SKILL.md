---
name: fast-ci-checks
description: Run and repair the dstack quality:fast and quality:full gates without weakening checks.
---

# Fast CI checks

Use this skill when a hook, local gate, or CI job fails.

## Gates

- `quality:fast` under 9 seconds: structure, lint, types, determinism, migrations, contract drift, unit tests
- `quality:full` under 2 minutes median: real Postgres, crash and deploy recovery, E2E

## Repair order

1. Read the failing command. Do not rerun blindly.
2. If `generated/` drifted, run the spec generator and inspect the action change that caused it.
3. If the import graph failed, move the import. Do not add an exception.
4. If a migration check failed, add a new numbered SQL file. Do not edit an applied migration.
5. If `check-dbos-patch` failed, restore `applicationVersion` and the patch marker.
6. Re-run the same command CI runs.

## Do not

- Skip hooks
- Raise timeouts to hide a slow check that belongs on `quality:full`
- Mark a required check optional
