import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// People only ever open the web app's address. These paths are passed on to the server behind it: the
// API and signing in, MCP with its sign-in pages, and the API reference. Route the same ones in production.
const server = process.env.API_URL ?? "http://localhost:3001";
const passedOn = ["/api", "/mcp", "/oauth", "/.well-known", "/docs", "/openapi.json"];

export default defineConfig({
  plugins: [tailwindcss(), tanstackStart(), react()],
  resolve: { tsconfigPaths: true },
  server: { proxy: Object.fromEntries(passedOn.map((path) => [path, server])) },
});
