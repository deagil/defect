# AI chat plugin

Keep this recipe when the app needs a chat surface backed by a model. Cut it when actions and MCP are enough.

## What it adds

- TanStack AI for the React chat surface
- `@tanstack/ai-effect` when the backend is Effect
- Vercel AI SDK behind `integrations/` for the model call

## Rules

- The model SDK is imported only in `integrations/`.
- Every model call has a deadline and an idempotency key.
- Chat may invoke actions. It does not contain business rules.
- Tool results come from the action runner.

## Keep

1. Add a model port and adapter under `integrations/`.
2. Add a chat route in `packages/web` that calls the API chat surface.
3. Project allowed actions as tools from `generated/mcp-tools.json`.

## Cut

Delete the chat route, the model adapter, and the AI packages. HTTP and MCP stay.
