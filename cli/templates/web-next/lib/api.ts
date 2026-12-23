import { createClient } from "@defect-app/server/client";

/** Typed calls to every action, with the session cookie. */
export const api = createClient("", undefined, () => `web ${window.location.pathname}`);
