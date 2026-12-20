---
name: frontend-web
description: Build the dstack web package with TanStack Start or Next.js, shadcn components, UI SDK WebMCP, and TanStack Query.
---

# Frontend web

Use this skill when changing `packages/web`.

## Choices

- TanStack Start 1.0 for private workspace apps (`--web tanstack`)
- Next.js for public or SEO apps (`--web next`)

## Rules

- Keep React standard. Do not import backend source except the generated HTTP client.
- Fetch and mutate through TanStack Query.
- Add UI with shadcn/create conventions (`components/ui`).
- Register WebMCP with `@ui-sdk/react/agent` (`createAgent`, `registerTools`).
- Authorization stays on the API. The browser tools do not grant access.

## Data

Import `api` from `@/lib/api`. Its types come from `packages/api/src/generated/client.ts`, so run `spec:generate` after an action change. Write actions need an idempotency key: make one when the form opens, and reuse it when the person retries.
