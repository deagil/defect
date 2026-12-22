import { and, eq, inArray } from "drizzle-orm";
import { Effect, Schema } from "effect";
import { conflict, defineAction, failure } from "../core/action.js";
import type { ReadDb } from "../core/tracked-db.js";
import { permission, permissionGrants, role, rolePermission, userRole } from "../db/platform-schema.js";

/** The permissions a person holds, through their roles and direct grants. */
export const heldBy = Effect.fn("heldBy")(function* (db: ReadDb, userId: string) {
  const viaRoles = yield* db
    .select({ permission: rolePermission.permission })
    .from(userRole)
    .innerJoin(rolePermission, eq(rolePermission.roleId, userRole.roleId))
    .where(eq(userRole.userId, userId));
  const direct = yield* db
    .select({ permission: permissionGrants.permission })
    .from(permissionGrants)
    .where(eq(permissionGrants.actorId, userId));
  return new Set([...viaRoles, ...direct].map((row) => row.permission));
});

/** Nobody gives out a permission they do not hold themselves. */
export function notHeld(held: Set<string>, wanted: Iterable<string>): string[] {
  return [...wanted].filter((name) => !held.has(name)).toSorted();
}

export const rolesSave = defineAction({
  name: "roles.save",
  kind: "write",
  auth: "session",
  permission: "roles.write",
  description:
    "Create a role, or replace an existing role's permissions. You can only include permissions you hold. " +
    "Managed roles follow the code and cannot be changed here.",
  input: Schema.Struct({
    name: Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9-]{0,62}$/)),
    description: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(500))),
    permissions: Schema.Array(Schema.String).check(Schema.isMaxLength(1000)),
  }),
  output: Schema.Struct({ name: Schema.String, permissions: Schema.Array(Schema.String) }),
  handler: function* (ctx, input) {
    const wanted = [...new Set(input.permissions)].toSorted();
    const known = wanted.length ? yield* ctx.db.select().from(permission).where(inArray(permission.name, wanted)) : [];
    const unknown = notHeld(new Set(known.map((each) => each.name)), wanted);
    if (unknown.length > 0) return yield* failure("invalid_input", `No action declares ${unknown.join(", ")}`);
    const missing = notHeld(yield* heldBy(ctx.db, ctx.actorId), wanted);
    if (missing.length > 0) {
      return yield* failure("forbidden", `You cannot grant ${missing.join(", ")}, which you do not hold`);
    }

    const [existing] = yield* ctx.db.select().from(role).where(eq(role.name, input.name)).for("update");
    if (existing?.managed) return yield* conflict(`${input.name} is managed by the code and holds every permission`);
    let roleId = existing?.id;
    if (!roleId) {
      const [created] = yield* ctx.db.insert(role).values({ name: input.name, description: input.description ?? "" });
      roleId = created?.id ?? "";
    } else if (input.description !== undefined && input.description !== existing?.description) {
      yield* ctx.db.update(role).set({ description: input.description }).where(eq(role.id, roleId));
    }

    const current = yield* ctx.db.select().from(rolePermission).where(eq(rolePermission.roleId, roleId));
    const currentNames = new Set(current.map((each) => each.permission));
    const removed = [...currentNames].filter((name) => !wanted.includes(name));
    if (removed.length > 0) {
      yield* ctx.db
        .delete(rolePermission)
        .where(and(eq(rolePermission.roleId, roleId), inArray(rolePermission.permission, removed)));
    }
    const added = wanted.filter((name) => !currentNames.has(name));
    if (added.length > 0) {
      const id = roleId;
      yield* ctx.db.insert(rolePermission).values(added.map((name) => ({ roleId: id, permission: name })));
    }
    return { name: input.name, permissions: wanted };
  },
});
