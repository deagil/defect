# Agent operating manual

This file is the operating manual for coding agents in this app, which was made with Defect's `--web-only`: a web app with no server, database or sign-in of its own. Read `docs/SPEC.md` for its rules. When this file and a check disagree, the check wins.

## Before you edit

1. Read the part of `docs/SPEC.md` about what you will touch.
2. Run `quality:fast` and keep the output. That is the baseline.

## Where code goes

- Everything is in `apps/web/`. "@/" stands for its source folder.
- Components: take them from shadcn before writing your own. They arrive in `components/ui`.
- Anything done in steps, such as onboarding or a long form: `Flow` from `components/flow`. See `docs/SPEC.md`.
- Data from elsewhere: fetch it through TanStack Query.

To bring in Defect's own fixes, commit everything and run `npx --allow-git=root github:deagil/defect update`. Settle the conflicts it names, keeping both sides where they do not contradict each other.

## Commands

From the app root:

```sh
# bun runtime: use "bun run" in place of "pnpm"
pnpm dev            # the app, on http://localhost:3000
pnpm quality:fast   # before every push
pnpm quality:full   # adds tsc and the build
pnpm format         # oxfmt, or bun fmt on bun; the pre-commit hook runs it on staged files
```

`quality:fast` must stay under 9 seconds. If a new check cannot fit, put it on `quality:full`.

## Hard rules

- Put no secret in code that reaches the browser. Anyone can read it there.
- Do not add `oxlint-disable` without a reason on the line above.
- Do not skip hooks with `--no-verify`.
- Do not weaken a check to make a change pass. Fix the change.
- Do not edit `checks/`. Its files are locked by `checks/lock.json`, and `quality:fast` fails if one changes. A change to a check belongs in Defect, or goes through `defect lock` with the reason in the pull request.

## Done

A change is done when `quality:full` passes and the behavior the user can observe matches the request. Report the commands you ran and the result.
