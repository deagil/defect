import { Context, Effect, Layer, ManagedRuntime, Schema } from "effect";
import { describe, expect, it } from "vitest";
import { actionRegistry, defineAction } from "../../src/core/action.js";
import { CurrentActor, Db, emit, ReadDb } from "../../src/core/context.js";
import { Conflict, ownErrors } from "../../src/core/failures.js";
import { permission } from "../../src/core/record-access.js";
import { AppDb } from "../../src/db/client.js";

class Archived extends Schema.TaggedError<Archived, { readonly brand: unique symbol }>()("Archived", {
  message: Schema.String,
}) {}
class Clocks extends Context.Service<Clocks, { readonly now: number }>()("test/Clocks") {}

const Done = Schema.Struct({ done: Schema.Boolean });
const common = { description: "x", input: Schema.Struct({}), output: Done };
const write = { ...common, kind: "write", http: "POST /x", access: permission("x") } as const;
const read = { ...common, kind: "read", http: "GET /x", access: permission("x") } as const;
const open = { ...common, kind: "write", http: "POST /x", access: "public" } as const;

const tick = defineAction({
  ...write,
  name: "tick",
  handler: function* () {
    const { now } = yield* Clocks;
    return { done: now > 0 };
  },
});

const handler = () => Effect.succeed({ done: true });
const useDb = function* () {
  yield* Db;
  return { done: true };
};

// Each `@ts-expect-error` is a mistake that must not compile. The type check fails if one does.
// Effect's own checker reports some of them too, and needs telling separately.
describe("defineAction", () => {
  it("accepts declared errors, in either way of writing a handler", () => {
    const viaGenerator = defineAction({
      ...write,
      name: "a",
      errors: [Archived],
      handler: function* () {
        yield* emit("x", {});
        return yield* new Archived({ message: "no" });
      },
    });
    const viaEffect = defineAction({
      ...write,
      name: "b",
      errors: [Archived],
      handler: () => Effect.fail(new Archived({ message: "no" })),
    });
    expect(ownErrors([...viaGenerator.errors, ...viaEffect.errors])).toEqual([
      { code: "Archived", status: 409, details: null },
      { code: "Archived", status: 409, details: null },
    ]);
  });

  it("refuses an error that is not declared", () => {
    defineAction({
      ...write,
      name: "a",
      errors: [Conflict],
      // @ts-expect-error Archived is not in `errors`.
      // @effect-diagnostics-next-line missingEffectError:off
      handler: function* () {
        if (yield* Effect.succeed(true)) return { done: true };
        return yield* new Archived({ message: "no" });
      },
    });
    defineAction({
      ...write,
      name: "b",
      // @ts-expect-error Archived is not in `errors`.
      // @effect-diagnostics-next-line missingEffectError:off
      handler: () => Effect.fail(new Archived({ message: "no" })),
    });
    expect(ownErrors([Conflict])).toEqual([]);
  });

  it("refuses services the kind of action does not have", () => {
    // @ts-expect-error A read has only `ReadDb`.
    defineAction({ ...read, name: "a", handler: useDb });
    defineAction({ ...write, name: "b", handler: useDb });
    defineAction({ ...read, name: "c", handler: () => Effect.as(ReadDb, { done: true }) });
    // @ts-expect-error A public action may have no actor.
    defineAction({ ...open, name: "d", handler: () => Effect.as(CurrentActor, { done: true }) });
    // @ts-expect-error Writes through `AppDb` would skip the transaction and the change log.
    const raw = defineAction({ ...write, name: "e", handler: () => Effect.as(AppDb, { done: true }) });
    expect(raw.name).toBe("e");
  });

  it("asks whoever runs an action for the services it uses", async () => {
    const actions = actionRegistry([
      tick,
      defineAction({ ...write, http: "POST /y", name: "b", handler: () => Effect.succeed({ done: true }) }),
    ]);
    const program = Effect.gen(function* () {
      const prepared = yield* actions["tick"]?.prepare({}) ?? Effect.die("no such action");
      return yield* prepared.run(Context.empty());
    });
    // @ts-expect-error Nothing provides Clocks.
    // @effect-diagnostics-next-line missingEffectContext:off
    const missing = () => ManagedRuntime.make(Layer.empty).runPromise(program);
    const runtime = ManagedRuntime.make(Layer.succeed(Clocks, { now: 1 }));
    expect(await runtime.runPromise(program)).toEqual({ done: true });
    await expect(missing()).rejects.toThrow(/Clocks/);
  });

  it("refuses two errors callers could not tell apart", () => {
    class Same extends Schema.TaggedError<Same, { readonly brand: unique symbol }>()("Archived", {
      message: Schema.String,
      why: Schema.String,
    }) {}
    const define = () =>
      defineAction({ ...write, name: "a", errors: [Archived, Same], handler: () => Effect.succeed({ done: true }) });
    expect(define).toThrow("a declares two errors called Archived");
  });

  it("refuses a route that does not fit the action", () => {
    const one = { ...write, input: Schema.Struct({ billId: Schema.String, pin: Schema.String }), handler };
    // @ts-expect-error A write is not a GET.
    expect(() => defineAction({ ...one, name: "a", http: "GET /bills" })).toThrow(/a read is a GET/);
    // @ts-expect-error A read is a GET.
    expect(() => defineAction({ ...read, name: "b", http: "POST /bills", handler })).toThrow(/a read is a GET/);
    // @ts-expect-error The input is called billId.
    expect(() => defineAction({ ...one, name: "c", http: "POST /bills/:id" })).toThrow(/id is in the route but not/);
    expect(() => defineAction({ ...one, name: "d", http: "POST /Bills//x" })).toThrow(/is not a route/);
    expect(() => defineAction({ ...one, name: "e", http: "DELETE /bills/:billId", redact: ["pin"] })).toThrow(
      /pin is in `redact`, so it cannot be in the URL/,
    );
    const list = [
      defineAction({ ...one, name: "f", http: "PUT /bills/:billId" }),
      defineAction({ ...one, name: "g", http: "PUT /bills/:pin" }),
    ];
    expect(() => actionRegistry(list)).toThrow("f and g share the route PUT /bills/:pin");
  });
});
