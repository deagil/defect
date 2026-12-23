---
name: app-shell
description: Add pages, navigation, dialogs, details panels and commands to an app that has the shell feature (apps/web/src/shell).
---

# App shell

Use this skill when adding or changing a page in a web app that has `apps/web/src/shell`. The rules of `frontend-web` hold here too.

## Where things are

- `src/shell/app.ts`: the app's name and its main places. The sidebar, the phone's tab bar, search and the `ui.navigate` command all come from this one list.
- `src/routes/_app/`: every page inside the shell. Only people who are signed in see them.
- `src/routes/`: pages outside it, such as `/sign-in`. Give them `Alone` from `@/shell/alone`.
- `src/styles.css`: the one place for colours, corners and fonts. The shell and every shadcn part take them from there, in light and dark. Never style a page with fixed colours.

## A page

```tsx
export const Route = createFileRoute("/_app/projects/")({ component: Projects, staticData: { title: "Projects" } });

function Projects() {
  return (
    <Page description="Everything your team works on." actions={<Button onClick={open}>New project</Button>}>
      …
    </Page>
  );
}
```

- `staticData.title` is the page's title, its breadcrumb and the browser tab's name. Pass `title` to `Page` only when it depends on data, such as a project's name.
- Breadcrumbs follow the routes. `/_app/projects/$id` is under Projects if `routes/_app/projects/route.tsx` has the title "Projects", and `projects/index.tsx` is the list without a title.
- Put a page in `navigation` only if it is one of the app's few main places. On a phone, up to five are tabs. With more, the first four are, and the rest are under More.
- `actions` are the page's buttons. They stay in the top bar when the page is scrolled. Keep it to one or two.

## Dialogs and details

- For a form or a question, use `ResponsiveDialog` with `DialogActions`. It is a dialog on a computer and a drawer from the bottom on a phone. Do not use `Dialog` or `Drawer` in a page yourself.
- For details of something in a list, pass an `Inspector` as the page's `inspector`. Keep what is selected in the address (`validateSearch`), so that it can be linked to and the back button closes it. `routes/_app/settings/commands.tsx` shows how.

## Commands

Anything a person can start with a button should be a command, so that search and agents can start it too:

```tsx
useCommands([
  defineCommand({
    name: "projects.create",
    title: "New project",
    label: { running: "Opening a new project", done: "Opened a new project" },
    description: "Opens the form for a new project, filled in. The person at the screen saves it.",
    fields: { name: { description: "The project's name", optional: true } },
    run: ({ name = "" }) => setDraft({ name }),
  }),
]);
```

- A command is there while the component that offers it is on the page. Those for the whole app are in `src/shell/shell.tsx`.
- Search shows the commands that need no values. Agents get all of them, through the browser tools `list_commands` and `run_command`.
- Prefer a command that opens a filled-in form over one that saves at once. If one does something that is hard to undo, give it `confirm`, and an agent has to ask the person first.
- Mark a button that saves, sends or removes with `data-agent-confirm="What it does"`, so that an agent leaves it to the person.
- Commands grant nothing. Whether someone may do a thing is up to the action's access rule.

## The gallery

`/dev/gallery` shows the look of the whole app, and every component with its states. It needs no sign-in, and is there in development only.

- **After changing `src/styles.css` or a file in `components/ui`,** look at it in light and dark, and on a phone's width, which "Phone" puts beside it.
- **To try a theme,** open Tune, or run the command `gallery.tune`. What it changes shows in the gallery only, until the file it copies is pasted over `src/styles.css`. `gallery.read` gives an agent the same file.
- **After `shadcn add NAME`,** add `src/gallery/examples/NAME.tsx`. Its `about` is one line on when to use the component. Each exported function is an example: its name is the title, a one-line `/** … */` above it is a note, and its code is shown below it. The first one stands for the component in the list.
- **`src/gallery/wall/`** has the cards and pages of the overview. Build them from `components/ui` and the theme's colours only, or they show something other than the theme.
