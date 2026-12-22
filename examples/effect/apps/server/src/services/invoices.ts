import { eq } from "drizzle-orm";
import type { EffectDrizzleQueryError } from "drizzle-orm/effect-core";
import { Context, Effect, Layer, Schema } from "effect";
import { invoiceAccess } from "../access/invoices.js";
import { Db, type Sight } from "../core/context.js";
import { type Forbidden, type NotFound, notFound } from "../core/failures.js";
import { invoices } from "../db/schema.js";

type Invoice = typeof invoices.$inferSelect;
type Status = Invoice["status"];

/** The invoice has moved on, so the change no longer makes sense. */
export class InvoiceInWrongStatus extends Schema.TaggedError<InvoiceInWrongStatus, { readonly brand: unique symbol }>()(
  "InvoiceInWrongStatus",
  { message: Schema.String, invoiceId: Schema.String, status: Schema.String },
  { httpApiStatus: 409 },
) {}

/** What the invoice actions share. Its methods work inside the calling action's transaction. */
export class Invoices extends Context.Service<
  Invoices,
  {
    /** The invoice, locked until the action ends, so a second caller waits and then sees the change. */
    readonly lock: (id: string) => Effect.Effect<Invoice, NotFound | EffectDrizzleQueryError, Sight>;
    /** The same, if its status is one of these. */
    readonly lockIn: (
      id: string,
      allowed: readonly Status[],
    ) => Effect.Effect<Invoice, InvoiceInWrongStatus | NotFound | EffectDrizzleQueryError, Sight>;
    readonly update: (
      id: string,
      changes: Partial<Omit<Invoice, "id">>,
    ) => Effect.Effect<void, Forbidden | EffectDrizzleQueryError, Db>;
  }
>()("app/Invoices") {
  static readonly layer = Layer.sync(Invoices, () => {
    const lock = Effect.fn("Invoices.lock")(function* (id: string) {
      // The whole row, because the actions decide by it. They do not return it.
      const [invoice] = yield* invoiceAccess.select({ where: eq(invoices.id, id), lock: true, everyField: true });
      return invoice ?? (yield* notFound("Invoice", id));
    });
    const lockIn = Effect.fn("Invoices.lockIn")(function* (id: string, allowed: readonly Status[]) {
      const invoice = yield* lock(id);
      const { status } = invoice;
      if (allowed.includes(status)) return invoice;
      const message = `Invoice ${id} is ${status}, not ${allowed.join(" or ")}`;
      return yield* new InvoiceInWrongStatus({ message, invoiceId: id, status });
    });
    const update = Effect.fn("Invoices.update")(function* (id: string, changes: Partial<Omit<Invoice, "id">>) {
      const db = yield* Db;
      yield* db.update(invoices).set(changes).where(eq(invoices.id, id));
    });
    return { lock, lockIn, update };
  });
}
