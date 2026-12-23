# Agent operating manual

This file is the operating manual for coding agents in a Defect repository or a generated Defect app. Read `docs/SPEC.md` for laws. When this file and a check disagree, the check wins.

## Before you edit

1. Read `docs/SPEC.md` sections for the folder you will touch.
2. Run `quality:fast` and keep the output. That is the baseline.
3. Change the action, then the projection, then the surface. Do not start at the surface.

## Where code goes

- New business capability: `apps/server/src/actions/<name>.ts` with `defineAction`, then add it to `actions/index.ts`, then run `spec:generate`.
- Who can see or change a table's records and fields: `defineAccess` in `apps/server/src/access/`, added to `access/index.ts`. See SPEC section 2.
- Logic that several actions share: a service in `apps/server/src/services/`, merged into `ServicesLive` in `services/index.ts`.
- New outbound vendor: `apps/server/src/integrations/<vendor>.ts`, with `defineIntegration`, then add its layer to `IntegrationsLive` in `integrations/index.ts`. Each method has a deadline and a key built from its input. Call it from a workflow step, never from an action.
- Durable or multi-step work: `apps/server/src/workflows/`, then add it to `workflows/index.ts` and save a history. Run `npx --allow-git=root github:deagil/defect add workflows` first if the app has no `workflows/` folder.
- New webhook: an entry in `apps/server/src/surfaces/webhook-sources.ts`.
- New protocol: `apps/server/src/surfaces/`. Call the action runner. Put no business rule there.
- New table: `apps/server/src/db/schema.ts` and the next numbered file in `db/migrations/`. A test compares the two. The folders in there belong to Defect and its features.
- UI: `apps/web/`. Use the generated client and TanStack Query.
- Anything done in steps, such as onboarding or a long form: `Flow` from `apps/web/`'s `components/flow`. See SPEC section 9.

<!-- defect:multi-tenant -->

This app is multi-tenant. Give each new table a required `org_id`, and include it in unique constraints. `Db` filters by it and fills it in, so do neither by hand. See SPEC section 8.

<!-- defect:end multi-tenant -->

Do not hand-edit `apps/server/src/generated/`. Do not edit a migration that has been applied.

Code between `// defect:feature NAME` and `// defect:end NAME` belongs to a feature, and `defect add` or `defect remove` replaces it whole. Put your own code outside these regions, and keep the `// defect:feature NAME (off)` markers. `defect.json` lists the app's features.

To bring in Defect's own fixes, commit everything and run `npx --allow-git=root github:deagil/defect update`. Settle the conflicts it names, keeping both sides where they do not contradict each other. SPEC section 7 has the rules.

## Commands

From the app root:

```sh
# bun runtime: use "bun run" in place of "pnpm"
pnpm quality:fast   # before every push, no database needed
pnpm quality:full   # adds integration tests, needs DATABASE_URL
pnpm spec:generate  # after changing an action
pnpm format         # oxfmt, or bun fmt on bun; the pre-commit hook runs it on staged files
```

`quality:fast` must stay under 9 seconds. If a new check cannot fit, put it on `quality:full`.

## Hard rules

- Write through `Db`. It keeps the change log.
- Yield a declared error for an expected failure, listed in the action's `errors`. Everything written so far rolls back.
- Lock a row with `.for("update")` before checking a status that decides the outcome.
- Build idempotency keys from the business record. Never use a random value.
- Give every action an `http` route named after the thing it is about, not after the action: `POST /invoices/:invoiceId/approve`. SPEC section 2 has the rules.
- Return a list in pages, with `pageInput` and `pageOutput`. SPEC section 2 has the rules.
- Give every action an `access`. Use a rule of the record it is about if the table has rules, and otherwise a permission of its own.
- Never rename, remove or reorder the steps of a deployed workflow. Give the new version a new name, and keep every saved history passing.
- Do not add `oxlint-disable` without a reason on the line above.
- Write "unexpected error" for a crash, not "defect". Defect is the name of the framework, and Effect's word for a crash.
- Do not skip hooks with `--no-verify`.
- Do not weaken a check to make a change pass. Fix the change.
- In an app, do not edit `checks/`. Its files are locked by `checks/lock.json`, and `quality:fast` fails if one changes. A change to a check belongs in Defect, or goes through `defect lock` with the reason in the pull request.

## Done

A change is done when `quality:fast` passes, `generated/` matches the action list, and the behavior the user can observe matches the request. Report the commands you ran and the result.
