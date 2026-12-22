import { and, eq } from "drizzle-orm";
import { Schema } from "effect";
import { defineAction, failure, notFound } from "../core/action.js";
import { role, rolePermission, user, userRole } from "../db/platform-schema.js";
import { heldBy, notHeld } from "./roles.save.js";

export const rolesAssign = defineAction({
  name: "roles.assign",
  kind: "write",
  auth: "session",
  permission: "roles.assign",
  description: "Give a person a role. You can only give a role whose permissions you all hold.",
  input: Schema.Struct({ userId: Schema.NonEmptyString, role: Schema.NonEmptyString }),
  output: Schema.Struct({ userId: Schema.String, role: Schema.String }),
  handler: function* (ctx, input) {
    const [found] = yield* ctx.db.select().from(role).where(eq(role.name, input.role));
    if (!found) return yield* notFound("Role", input.role);
    const [person] = yield* ctx.db.select({ id: user.id }).from(user).where(eq(user.id, input.userId));
    if (!person) return yield* notFound("User", input.userId);
    const grants = yield* ctx.db.select().from(rolePermission).where(eq(rolePermission.roleId, found.id));
    const missing = notHeld(
      yield* heldBy(ctx.db, ctx.actorId),
      grants.map((grant) => grant.permission),
    );
    if (missing.length > 0) {
      return yield* failure("forbidden", `You cannot give ${input.role}: you do not hold ${missing.join(", ")}`);
    }

    const holds = and(eq(userRole.userId, person.id), eq(userRole.roleId, found.id));
    const [already] = yield* ctx.db.select().from(userRole).where(holds);
    if (!already) yield* ctx.db.insert(userRole).values({ userId: person.id, roleId: found.id });
    return { userId: person.id, role: found.name };
  },
});
