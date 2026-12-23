import { createFileRoute, notFound } from "@tanstack/react-router";
import { lazy } from "react";

/**
 * Every component of the app on one page, to judge and tune how it looks. It is there in development
 * only: a build has neither the page nor anything in src/gallery.
 */
export const Route = createFileRoute("/dev/gallery")({
  // What has been tuned is known only to the browser. A build answers "not found" from the server.
  ssr: !import.meta.env.DEV,
  beforeLoad: () => {
    if (!import.meta.env.DEV) throw notFound();
  },
  component: import.meta.env.DEV ? lazy(() => import("@/gallery/frame")) : undefined,
});
