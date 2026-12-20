# Docs plugin

Keep this recipe when the app needs a human-readable API reference and guides. Cut it when Scalar `/docs` is enough.

## What it adds

- Fumadocs with `fumadocs-openapi` for the generated `openapi.json`
- MDX pages for guides
- Works with TanStack Start and Next.js
- No vendor branding in the generated pages

## Keep

1. Add a docs route in `packages/web`.
2. Point `fumadocs-openapi` at `packages/api/src/generated/openapi.json`.
3. Write guides as MDX next to the generated reference.
4. Regenerate the OpenAPI file from actions. Do not edit it by hand.

## Cut

Remove the docs route, the Fumadocs packages, and the MDX folder. The API still serves `/docs` and `/openapi.json`.
