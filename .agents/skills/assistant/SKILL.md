---
name: assistant
description: Change what the assistant beside every page can do, when it asks the person first, and which model it uses (apps/web/src/assistant).
---

# Assistant

Use this skill when working on the chat panel, or when making a page or an action easy for it to use.

## How it works

- The browser holds the conversation. `conversation.ts` asks `POST /api/assistant` for one step of the model, does what the model asks for, and asks again until it is done.
- `apps/server/src/surfaces/assistant.ts` has the instructions and the limit on use. The key never leaves the server.
- Everything runs as the person who is signed in. The assistant can do nothing that they cannot.
- `apps/server/src/integrations/assistant-model.ts` is the only file that names a model or a provider. To swap it, make another `LanguageModel` there.

## Making something it can use

- **A page**: nothing to do. It reads the text, and works every ui-sdk part by its label, so give each field a label.
- **A command** (`useCommands`): it sees those of the open page. The `description` is what it goes by.
- **An action**: it gets every action that MCP clients get. `mcp: "hidden"` keeps one from both.

## When it asks first

It asks before it presses a button marked `data-agent-confirm`, submits a form, runs a command that has `confirm`, or runs an action that writes. It does not ask before pressing any other button, so mark each button that saves, sends or removes something without a form.

Values it fills in can be undone with one press until the person keeps them or asks something else. What was saved cannot.

`data-agent-hidden` keeps a part of a page from it, and `data-agent-secret` keeps the value of a field.

## Rules

- Never edit or cut `messages` in `conversation.ts`. Claude refuses a history that has changed. Add to it.
- What tools return can hold text by other people. Do not make the assistant act without asking because a page or an action says so.
