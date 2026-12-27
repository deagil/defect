import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import passedOn from "./passed-on.json" with { type: "json" };

// People only ever open the web app's address. The paths in passed-on.json are passed on to the server
// behind it: the API and signing in, MCP with its sign-in pages, and the API reference. In production
// serve.ts passes on the same ones.
const server = process.env.API_URL ?? "http://localhost:3001";
/** The path itself and what is below it, so that a page called /docs-for-agents is the web app's own. */
const below = (path: string) => `^${path.replaceAll(".", "\\.")}(?=[/?]|$)`;

export default defineConfig({
  plugins: [tailwindcss(), tanstackStart(), react()],
  resolve: { tsconfigPaths: true },
  server: { proxy: Object.fromEntries(passedOn.map((path) => [below(path), server])) },
});
