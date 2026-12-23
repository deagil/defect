import { createFileRoute } from "@tanstack/react-router";
import { lazy } from "react";

export const Route = createFileRoute("/dev/gallery/assistant")({
  component: import.meta.env.DEV ? lazy(() => import("@/gallery/assistant")) : undefined,
});
