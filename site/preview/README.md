# The style preview

A made-up app in every look that `defect new` can give one. `pnpm site:preview` makes it in `site/dist/preview/`, and the page in `site/` shows it in a frame. It can be served from any folder, needs no server, and asks no other site for anything.

It is the real web app: `build.ts` makes one with the assistant, and builds it once for each of shadcn's styles. Only what needs a server is replaced, by the files in `app/stand/`. Colours, fonts, corners and menus come from shadcn's site while it is made, as they do for a new app. `looks.ts` stops the build if its colours are not the ones shadcn gives.

## Showing it

Give the look in the address, and later in messages:

```js
frame.src = "preview/index.html#preset=b27Gcu70&pointer=1&dark=0";
frame.contentWindow.postMessage({ type: "look", preset: "b27Gcu70", pointer: true, dark: false }, "*");
```

- What a message leaves out stays as it was.
- Its answer is `{ type: "ready" }`, once the app can be seen. Another component style loads the page again, so it can come more than once.
- `{ type: "view", view }` comes whenever the person moves on: another page, further down, or further in the conversation. Send the same message to another frame, and it shows the same place in its own style. Nobody has to use it.
- Icons are always Lucide's.
- `pack` picks a style pack, such as `godu`, and an empty one goes back to shadcn. The public page has none, so there it does nothing.
- The assistant is open beside the page from 1024 pixels wide.
