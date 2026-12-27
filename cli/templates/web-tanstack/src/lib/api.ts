import { createClient } from "@defect-app/server/client";
import { createIsomorphicFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";

// Pages are drawn on the web app's server first. There the API is at API_URL, and nothing sends the
// visitor's cookie and address by itself, so each call takes them from the request for the page.
const address = createIsomorphicFn()
  .client(() => "")
  .server(() => new URL(process.env.API_URL ?? "http://localhost:3001").origin);

const visitor = createIsomorphicFn()
  .client((): Record<string, string> => ({}))
  .server((): Record<string, string> => {
    const { headers } = getRequest();
    const sent = ["cookie", "x-forwarded-for"].map((name) => [name, headers.get(name)] as const);
    return Object.fromEntries(sent.flatMap(([name, value]) => (value === null ? [] : [[name, value]])));
  });

const page = createIsomorphicFn()
  .client(() => window.location.pathname)
  .server(() => new URL(getRequest().url).pathname);

/** What goes wrong while a page is drawn is sent with it, so where the API is stays in the log. */
const unreachable = createIsomorphicFn()
  .client((error: unknown): never => {
    throw error;
  })
  .server((error: unknown): never => {
    console.error(`${page()}: the API cannot be reached`, error);
    throw new Error("The API cannot be reached");
  });

const client = createClient(address(), visitor, () => `web ${page()}`);

/** Typed calls to every action as the visitor, from a page or from its `loader`. */
export const api: typeof client = {
  call: (name, ...input) => client.call(name, ...input).catch(unreachable),
};
