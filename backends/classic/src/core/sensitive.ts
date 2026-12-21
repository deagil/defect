import type { InferSelectModel } from "drizzle-orm";
import { getTableColumns } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";

export const REDACTED = "[redacted]";

const marked = new WeakMap<PgTable, ReadonlySet<string>>();

/**
 * Marks columns whose values must never be stored in the change log. Wrap the table where it
 * is defined, and use the property names:
 *
 *   export const apiKeys = sensitive(pgTable("api_keys", { id: text("id").primaryKey(), secret: text("secret") }), ["secret"]);
 */
export function sensitive<T extends PgTable>(table: T, columns: readonly (keyof InferSelectModel<T> & string)[]): T {
  const known = Object.keys(getTableColumns(table));
  for (const column of columns) {
    if (!known.includes(column)) throw new Error(`sensitive: the table has no column ${column}`);
  }
  marked.set(table, new Set(columns));
  return table;
}

/** A copy of the row with every sensitive column replaced. The row itself is not changed. */
export function redactRow(table: PgTable, row: Record<string, unknown> | null): Record<string, unknown> | null {
  const columns = marked.get(table);
  if (!row || !columns) return row;
  return Object.fromEntries(
    Object.entries(row).map(([key, value]) => [key, columns.has(key) && value != null ? REDACTED : value]),
  );
}

/** The values of a row's sensitive columns, as text, so they can be scrubbed from error reports. */
export function sensitiveValues(table: PgTable, row: Record<string, unknown> | null | undefined): string[] {
  const columns = marked.get(table);
  if (!row || !columns) return [];
  return [...columns].flatMap((column) => {
    const value = row[column];
    if (value == null) return [];
    return [typeof value === "string" ? value : JSON.stringify(value)];
  });
}
