# Defect specification v1, for an app that is only a web app

An app conforms when the checks in `checks/` pass on that revision and the observable behavior below holds.

## The app

`defect.json` records `webOnly`: the app has no server, database or sign-in from Defect. That is fixed when the app is made, and so is the runtime. Defect's features all need its server, so this app has none, and `defect add` refuses them. If it comes to need a server, make a new app without `--web-only` and move the pages over.

`apps/web` is standard React.

- It starts as `shadcn init --preset b27Gcu70 --base ui-sdk --pointer` makes it: the theme, light and dark, and the button. Run `shadcn add dialog` in `apps/web` for more. The colours are in its one CSS file, and dark ones apply inside an element with the class `dark`.
- Files in `components/ui` are yours to change. The unused code check leaves them alone, since shadcn copies in more parts than a page uses. A few lint rules that shadcn's own code breaks are off there too, listed at the end of `checks/oxlintrc.json`.
- `defect new --preset CODE` gives it another look from [shadcn/create](https://ui.shadcn.com/create). `defect.json` records the code.
- `@ui-sdk/react` registers WebMCP tools in the browser, so an agent there can use the page's components.
- TanStack Query is set up for data from elsewhere.
- `dev` serves the app on port 3000. It needs no Docker.

<!-- Stepped flows -->

## Updates

`defect update` brings the app up to the latest Defect and keeps its own changes. `defect.json` records the `version` the app is up to date with, which is a commit of Defect. Git merges what changed since. It needs everything committed, and leaves its changes staged for you to check and commit. `git reset --merge` undoes them until then.

- **Clashes:** where you and Defect changed the same lines, it is a git conflict and the summary names the file.
- **Yours for good:** `README.md` and the sample home page are never updated. With `--preset`, neither are `components.json`, the stylesheet, `lib/utils.ts` and `components/ui/`.
- **`checks/`** is merged, and the lock written again. A check that was changed without `defect lock` still fails.

## Quality pipeline

`checks/scripts/quality.ts` is the gate. Hooks, CI, and people all run that file.

| Gate           | Runs                                                                  | Where           |
| -------------- | --------------------------------------------------------------------- | --------------- |
| `quality:fast` | format, structure, locked checks, imports, unused code, lint, types   | pre-push and CI |
| `quality:full` | all of the above, then `tsc` as a reference type check, and the build | CI              |

The files in `checks/` are copied from Defect and locked: `checks/lock.json` holds their SHA-256 fingerprints. `defect lock` records a deliberate change.

Generated apps gate the `required` CI job on both. Make `required` the required check on `main`.
