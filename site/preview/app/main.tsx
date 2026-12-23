import "./style.css";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  type AnyRoute,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { type ReactNode, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { Route as Shell } from "@/routes/_app";
import { Route as Members } from "@/routes/_app/members";
import { Route as Settings } from "@/routes/_app/settings/route";
import { Route as Account } from "@/routes/_app/settings/account";
import { Route as Commands } from "@/routes/_app/settings/commands";
import { Route as SettingsHome } from "@/routes/_app/settings/index";
import { theme, useTheme } from "@/shell/theme";
import { Components, Home, Projects } from "./pages";
import { shareView } from "./view";

/** The app's shell and its real pages, with pages of made-up data, and no server. */

const root = createRootRoute({ component: Root, notFoundComponent: () => <p className="p-8">Not in this preview.</p> });

function Root() {
  useTheme();
  useEffect(() => {
    // The next frame is the first one with the app in it.
    const frame = requestAnimationFrame(() => {
      void document.fonts.ready.then(() => window.parent.postMessage({ type: "ready" }, "*"));
    });
    return () => cancelAnimationFrame(frame);
  }, []);
  return <Outlet />;
}

/** Puts one of the app's own routes in this tree, as its generated route tree does. */
function place(route: AnyRoute, parent: () => AnyRoute, path: string): AnyRoute {
  const options = { id: path, path, getParentRoute: parent };
  return route.update(options as never);
}

const shell: AnyRoute = Shell.update({ id: "/_app", getParentRoute: () => root } as never);
const inShell = () => shell;
const page = (path: string, title: string, component: () => ReactNode): AnyRoute =>
  createRoute({ getParentRoute: inShell, path, component, staticData: { title } });
const settings = place(Settings, inShell, "/settings");
const inSettings = () => settings;

const routeTree = root.addChildren([
  shell.addChildren([
    page("/", "Home", Home),
    page("/projects", "Projects", Projects),
    page("/components", "Components", Components),
    place(Members, inShell, "/members"),
    settings.addChildren([
      place(SettingsHome, inSettings, "/"),
      place(Account, inSettings, "/account"),
      place(Commands, inSettings, "/commands"),
    ]),
  ]),
]);

const router = createRouter({ routeTree, history: createMemoryHistory() });
shareView(router);
// load.ts has set it already, from the address.
theme.set(document.documentElement.classList.contains("dark") ? "dark" : "light");

// Wide enough for the assistant to be beside the page, it starts open, because it is part of what to look at.
localStorage.setItem("assistant", window.matchMedia("(width >= 64rem)").matches ? "open" : "closed");

// The question of the assistant takes the keyboard when it appears. In a page inside another that would take it
// from what the person is typing there, so nothing may until they have used the preview itself.
const focus = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "focus") ?? {};
HTMLElement.prototype.focus = () => {};
const allowFocus = () => void Object.defineProperty(HTMLElement.prototype, "focus", focus);
for (const event of ["pointerdown", "keydown"])
  window.addEventListener(event, allowFocus, { capture: true, once: true });

const element = document.querySelector("#root");
if (!element) throw new Error("The page has no #root");
createRoot(element).render(
  <QueryClientProvider client={new QueryClient()}>
    <RouterProvider router={router as never} />
  </QueryClientProvider>,
);
