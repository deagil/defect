import { bigint, index, pgTable, text, timestamp } from "drizzle-orm/pg-core";
// dstack:multi-tenant
import { organisation } from "./platform-schema.js";
// dstack:end multi-tenant

/** What is known about each file. The files themselves are in the storage service. */
export const storedFiles = pgTable(
  "stored_files",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    // dstack:multi-tenant
    orgId: text("org_id")
      .notNull()
      .references(() => organisation.id, { onDelete: "cascade" }),
    // dstack:end multi-tenant
    name: text("name").notNull(),
    contentType: text("content_type").notNull(),
    sizeBytes: bigint("size_bytes", { mode: "number" }).notNull(),
    /** Who added it: a person, or a caller such as `workflow:invoice-payout`. */
    uploadedBy: text("uploaded_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    /** Null until the upload is finished. Only the uploader can see the file until then. */
    uploadedAt: timestamp("uploaded_at", { withTimezone: true }),
    /** Set when someone deletes it. The row goes once the file itself is gone from storage. */
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  // dstack:multi-tenant
  (table) => [index("stored_files_org_id_created_at_idx").on(table.orgId, table.createdAt)],
  // dstack:end multi-tenant
  // dstack:single-tenant
  // (table) => [index("stored_files_created_at_idx").on(table.createdAt)],
  // dstack:end single-tenant
);
