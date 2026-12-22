import { type Feature, server, servicePort } from "./feature.js";

const FOLDER_SERVER = "src/integrations/storage-folder.ts";
const CLEANUP_RUN = "src/workflows/histories/file-cleanup.1.json";
const SINGLE_TENANT_CLEANUP_RUN = "backends/effect/single-tenant/src/workflows/histories/file-cleanup.1.json";

export const storage: Feature = {
  name: "storage",
  title: "File storage",
  summary: "Uploads and downloads with S3 or any service like it, and a local folder in development",
  onByDefault: false,
  // Deleting a file calls the storage service, which only a workflow step may do.
  requires: ["workflows"],
  files: ({ manifest }) => [
    server("src/core/storage.ts"),
    server("src/db/storage-schema.ts"),
    server("src/db/migrations/storage"),
    server("src/services/files.ts"),
    server("src/integrations/storage.ts"),
    server(FOLDER_SERVER),
    server("src/workflows/files.workflow.ts"),
    // Its steps name the organisation, so an app without organisations has a saved run of its own.
    manifest.multiTenant ? server(CLEANUP_RUN) : { ...server(CLEANUP_RUN), from: SINGLE_TENANT_CLEANUP_RUN },
    server("src/workflows/histories/file-removal.1.json"),
    server("src/workflows/histories/file-removal.2.json"),
    server("src/actions/files.create.ts"),
    server("src/actions/files.delete.ts"),
    server("src/actions/files.download-link.ts"),
    server("src/actions/files.finish.ts"),
    server("src/actions/files.forget.ts"),
    server("src/actions/files.leftovers.ts"),
    server("src/actions/files.list.ts"),
    server("src/actions/files.upload-link.ts"),
    server("tests/unit/storage.test.ts"),
    server("tests/integration/files.test.ts"),
  ],
  regions: () => [
    server("src/actions/index.ts"),
    server("src/db/schema.ts"),
    server("src/integrations/index.ts"),
    server("src/services/index.ts"),
    server("src/workflows/index.ts"),
    server("tests/support/server.ts"),
  ],
  env: ({
    manifest,
  }) => `# Where files are kept: the address of a bucket at S3, or at any service with the same API, such as R2.
# With a localhost address, \`dev\` keeps them in a folder, apps/server/.storage. That is only for development.
# A real bucket needs a CORS rule that lets the web app's address send PUT with a content-type header.
STORAGE_URL=http://localhost:${servicePort(manifest.name, "storage")}/files
STORAGE_REGION=auto
STORAGE_ACCESS_KEY_ID=development
STORAGE_SECRET_ACCESS_KEY=development
# The largest file people can upload. At most 5000.
STORAGE_MAX_FILE_MB=100
`,
  scripts: ({ manifest }) => ({
    "dev:storage":
      manifest.runtime === "bun"
        ? `bun run --cwd apps/server ${FOLDER_SERVER}`
        : `pnpm --filter ./apps/server exec tsx ${FOLDER_SERVER}`,
  }),
};
