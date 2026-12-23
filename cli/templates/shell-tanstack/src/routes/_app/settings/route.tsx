import { createFileRoute } from "@tanstack/react-router";

/** Gives the pages below it "Settings" in their breadcrumbs. */
export const Route = createFileRoute("/_app/settings")({ staticData: { title: "Settings" } });
