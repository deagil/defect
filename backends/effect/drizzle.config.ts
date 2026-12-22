// For Drizzle Studio, which `dev` starts. Migrations are written by hand in src/db/migrations.
import { defineConfig } from "drizzle-kit";
import { loadDotEnv } from "./src/env.js";

loadDotEnv();

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/db/schema.ts",
  dbCredentials: { url: process.env.DATABASE_URL ?? "" },
});
