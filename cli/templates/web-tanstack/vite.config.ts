import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// The browser talks to one origin. In production, route these two paths to the API in your proxy.
const api = "http://localhost:3000";

export default defineConfig({
  plugins: [tailwindcss(), tanstackStart(), react()],
  resolve: { tsconfigPaths: true },
  server: { proxy: { "/actions": api, "/api/auth": api } },
});
