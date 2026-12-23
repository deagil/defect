import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { type Feature, servicePort } from "../src/features/feature.js";
import { repoRoot } from "../src/place.js";

/** Its files, as the backend would have them, by path in apps/server. */
const FILES = {
  "src/db/notes-schema.ts": `import { pgTable, text } from "drizzle-orm/pg-core";
// defect:multi-tenant
import { organisation } from "./platform-schema.js";
// defect:end multi-tenant

export const notes = pgTable("feature_notes", {
  id: text("id")
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID()),
  // defect:multi-tenant
  orgId: text("org_id")
    .notNull()
    .references(() => organisation.id, { onDelete: "cascade" }),
  // defect:end multi-tenant
  body: text("body").notNull(),
});
`,
  "src/db/migrations/notes/0001_notes.sql": `CREATE TABLE feature_notes (
  id text PRIMARY KEY,
  -- defect:multi-tenant
  org_id text NOT NULL REFERENCES auth.organisation(id) ON DELETE CASCADE,
  -- defect:end multi-tenant
  body text NOT NULL
);
`,
  "src/actions/notes.add.ts": `import { Schema } from "effect";
import { defineAction } from "../core/action.js";
import { Db } from "../core/context.js";
import { permission } from "../core/record-access.js";
import { notes } from "../db/notes-schema.js";

export const notesAdd = defineAction({
  name: "notes.add",
  kind: "write",
  http: "POST /notes",
  access: permission("notes.add"),
  label: { running: "Keeping a note", done: "Kept a note" },
  description: "Keep a note.",
  input: Schema.Struct({ body: Schema.String }),
  output: Schema.Struct({ body: Schema.String }),
  handler: function* ({ body }) {
    const db = yield* Db;
    yield* db.insert(notes).values({ body });
    return { body };
  },
});
`,
};

const wrap = (indent: string, ...lines: string[]) =>
  [`// defect:feature notes`, ...lines, `// defect:end notes`].map((line) => `${indent}${line}`).join("\n");

/** Its part of the files it shares, with the line of an app that each region goes before. */
const REGIONS = [
  {
    file: "src/actions/index.ts",
    regions: [
      { before: "import { rolesAssign }", text: wrap("", 'import { notesAdd } from "./notes.add.js";') },
      { before: "  rolesAssign,", text: wrap("  ", "notesAdd,") },
    ],
  },
  {
    file: "src/db/schema.ts",
    regions: [{ before: "export * from", text: wrap("", 'export * from "./notes-schema.js";') }],
  },
  {
    file: "src/env.ts",
    regions: [
      {
        before: "  // IPv4, because",
        text: wrap("  ", 'NOTES_URL: Config.withDefault(text("NOTES_URL"), "http://127.0.0.1:1"),'),
      },
      { before: "    host: found.HOST", text: wrap("    ", "notesUrl: found.NOTES_URL,") },
    ],
  },
];

/** A feature with a setting, an action, a table, a service and a program. `folder` is where its files are written. */
export function notesFeature(folder: string): Feature {
  for (const [path, text] of Object.entries(FILES)) {
    mkdirSync(dirname(join(folder, path)), { recursive: true });
    writeFileSync(join(folder, path), text);
  }
  return {
    name: "notes",
    title: "Notes",
    summary: "Notes, for the tests",
    onByDefault: false,
    files: () =>
      ["src/db/notes-schema.ts", "src/db/migrations/notes", "src/actions/notes.add.ts"].map((path) => ({
        from: relative(repoRoot, join(folder, path)),
        to: `apps/server/${path}`,
      })),
    regions: () =>
      REGIONS.map(({ file, regions }) => ({
        to: `apps/server/${file}`,
        text: regions.map(({ text }) => text).join("\n"),
      })),
    env: ({ manifest }) =>
      `# Where notes are copied to.\nNOTES_URL=http://127.0.0.1:${servicePort(manifest.name, "notes")}\n`,
    service: ({ manifest }) => `  notes:
    image: nginx:1-alpine
    ports:
      - 127.0.0.1:${servicePort(manifest.name, "notes")}:80
`,
    scripts: () => ({ "dev:notes": "echo notes" }),
  };
}

/** Puts the markers in an app that it would have been made with, had the backend had the regions. */
export function markNotes(app: string): void {
  for (const { file, regions } of REGIONS) {
    const path = join(app, "apps/server", file);
    let text = readFileSync(path, "utf8");
    // A list with a comment in it has one entry to a line, as oxfmt writes it.
    text = text.replace(/actionRegistry\(\[(\w.*)\]\);/, (_, list: string) => {
      return `actionRegistry([\n${list
        .split(", ")
        .map((name) => `  ${name},\n`)
        .join("")}]);`;
    });
    for (const { before, text: region } of regions) {
      if (!text.includes(`\n${before}`) && !text.startsWith(before)) throw new Error(`${file} has no ${before}`);
      const indent = /^ */.exec(region)?.[0] ?? "";
      text = text.replace(before, `${indent}// defect:feature notes (off)\n${before}`);
    }
    writeFileSync(path, text);
  }
}
