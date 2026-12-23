import { join } from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

/** The files of the app that need a server, and what is there instead. */
const standIns: Record<string, string> = {
  "lib/auth.ts": "auth.ts",
  "lib/api.ts": "api.ts",
  "shell/app.ts": "app.ts",
  "assistant/conversation.ts": "conversation.ts",
};
const here = import.meta.dirname;
const src = join(here, "..");

const withoutServer: Plugin = {
  name: "stand-ins",
  enforce: "pre",
  async resolveId(source, importer, options) {
    const found = await this.resolve(source, importer, { ...options, skipSelf: true });
    const name = Object.keys(standIns).find((path) => found?.id === join(src, path));
    return name === undefined ? found : join(here, "stand", standIns[name] ?? "");
  },
};

/** Makes one script and one stylesheet, with everything in them. */
export default defineConfig({
  root: join(src, ".."),
  logLevel: "warn",
  resolve: { tsconfigPaths: true },
  plugins: [withoutServer, tailwindcss(), react()],
  define: { "process.env.NODE_ENV": JSON.stringify("production") },
  build: {
    outDir: "preview-dist",
    // Fonts of a pack go in its stylesheet.
    assetsInlineLimit: Number.MAX_SAFE_INTEGER,
    chunkSizeWarningLimit: 2000,
    lib: {
      entry: join(here, "main.tsx"),
      formats: ["iife"],
      name: "preview",
      fileName: () => "app.js",
      cssFileName: "app",
    },
  },
});
