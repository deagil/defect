import { createFileRoute } from "@tanstack/react-router";
import { lazy } from "react";

export const Route = createFileRoute("/dev/gallery/components/")({
  component: import.meta.env.DEV ? lazy(() => import("@/gallery/inventory")) : undefined,
});
