import { QueryClient } from "@tanstack/react-query";
import { createRouter } from "@tanstack/react-router";
import { setupRouterSsrQueryIntegration } from "@tanstack/react-router-ssr-query";
import { routeTree } from "./routeTree.gen";

/** Called once in the browser, and once for each page on the server, so that visitors share no data. */
export function getRouter() {
  // What the server fetched for a page is new enough for the browser not to ask again at once.
  const queryClient = new QueryClient({ defaultOptions: { queries: { staleTime: 5_000 } } });
  const router = createRouter({
    routeTree,
    context: { queryClient },
    scrollRestoration: true,
    defaultErrorComponent: () => <p className="p-8">Something went wrong. Try again in a moment.</p>,
  });
  setupRouterSsrQueryIntegration({ router, queryClient });
  return router;
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof getRouter>;
  }
}
