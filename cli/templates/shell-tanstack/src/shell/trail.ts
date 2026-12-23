import { useMatches, useRouter } from "@tanstack/react-router";
import { useEffect } from "react";
import { appName } from "./app";

declare module "@tanstack/react-router" {
  interface StaticDataRouteOption {
    /** The page's title, and its name in the breadcrumbs. */
    title?: string;
  }
}

export type Crumb = { path: string; title: string };

/** The pages above this one, and this one last. They are the open routes that have a title. */
export function useTrail(title?: string): Crumb[] {
  const crumbs = useMatches({
    select: (matches) =>
      matches.flatMap(({ pathname, staticData }) =>
        staticData.title === undefined ? [] : [{ path: pathname, title: staticData.title }],
      ),
  });
  const last = crumbs.at(-1);
  if (title === undefined || !last) return crumbs;
  return [...crumbs.slice(0, -1), { ...last, title }];
}

/** What the pages in this tab's history were called, by their place in it. */
const visited = new Map<number, Crumb>();

/** Names the browser's tab, and gives the page before this one, for a back button that says where it goes. */
export function useVisit(page: Crumb): Crumb | undefined {
  const { history } = useRouter();
  const { __TSR_index: index } = history.location.state;
  const { path, title } = page;
  useEffect(() => {
    visited.set(index, { path, title });
    document.title = title === appName ? title : `${title} · ${appName}`;
  }, [index, path, title]);
  const before = visited.get(index - 1);
  return before?.path === path ? undefined : before;
}
