import { bigint, index, pgTable, text, timestamp } from "drizzle-orm/pg-core";
// defect:multi-tenant
import { organisation } from "./platform-schema.js";
// defect:end multi-tenant

/** What is known about each file. The files themselves are in the storage service. */
export const storedFiles = pgTable(
  "stored_files",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    // defect:multi-tenant
    orgId: text("org_id")
      .notNull()
      .references(() => organisation.id, { onDelete: "cascade" }),
    // defect:end multi-tenant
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
  // defect:multi-tenant
  (table) => [index("stored_files_org_id_created_at_idx").on(table.orgId, table.createdAt)],
  // defect:end multi-tenant
  // defect:single-tenant
  // (table) => [index("stored_files_created_at_idx").on(table.createdAt)],
  // defect:end single-tenant
);
