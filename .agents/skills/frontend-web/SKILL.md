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

The generated client is produced from `packages/api/src/generated/openapi.json`. After an action change, regenerate the API artifacts, then refresh the client.
