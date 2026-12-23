---
name: frontend-web
description: Build the Defect web package with TanStack Start or Next.js, shadcn components, UI SDK WebMCP, and TanStack Query.
---

# Frontend web

Use this skill when changing `apps/web`.

## Choices

- TanStack Start 1.0 for private workspace apps (`--web tanstack`)
- Next.js for public or SEO apps (`--web next`)

## Rules

- Keep React standard. Do not import backend source except the generated HTTP client.
- Fetch and mutate through TanStack Query.
- Take components from shadcn before writing your own: `bunx --bun shadcn add dialog` (or `pnpm exec shadcn`) in `apps/web`. `components.json` has the style.
- Build anything done in steps, such as onboarding or a long form, with `Flow` from `@/components/flow/flow`. Questions are data. SPEC section 9 shows how, and `components/sign-in.tsx` is a full example.
- Use the theme's colours, such as `bg-background` and `text-muted-foreground`, never fixed ones such as `bg-neutral-900`. They change with dark mode.
- Register WebMCP with `@ui-sdk/react/agent` (`createAgent`, `registerTools`).
- Authorization stays on the API. The browser tools do not grant access.

## Data

Import `api` from `@/lib/api`. Its types come from `apps/server/src/generated/client.ts`, so run `spec:generate` after an action change. Write actions need an idempotency key: make one when the form opens, and reuse it when the person retries.
