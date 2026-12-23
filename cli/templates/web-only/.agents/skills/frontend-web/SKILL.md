---
name: frontend-web
description: Build this web app with TanStack Start or Next.js, shadcn components, UI SDK WebMCP, and TanStack Query.
---

# Frontend web

Use this skill when changing `apps/web`. The app has no server of its own.

## Rules

- Keep React standard.
- Fetch through TanStack Query.
- Take components from shadcn before writing your own: `bunx --bun shadcn add dialog` (or `pnpm exec shadcn`) in `apps/web`. `components.json` has the style.
- Build anything done in steps, such as onboarding or a long form, with `Flow` from `@/components/flow/flow`. Questions are data. `docs/SPEC.md` shows how, under "Stepped flows".
- Use the theme's colours, such as `bg-background` and `text-muted-foreground`, never fixed ones such as `bg-neutral-900`. They change with dark mode.
- Register WebMCP with `@ui-sdk/react/agent` (`createAgent`, `registerTools`).
- Put no secret in code that reaches the browser. Anyone can read it there.

## When a check fails

- `format`: run `pnpm format` (or `bun fmt .`). Do not change `.oxfmtrc.json` to make a diff go away.
- `unused code`: delete it, or use it.
- `locked checks`: a file in `checks/` was edited. Undo it and fix the code the check flagged. Never run `defect lock` to make this pass.
