import { eq } from "drizzle-orm";
import { Schema } from "effect";
import { conflict, defineAction, failure, notFound } from "../core/action.js";
import { member, role, rolePermission, userRole } from "../db/platform-schema.js";
import { onlyAdmin } from "./org.remove-member.js";
import { heldBy, notHeld } from "./roles.save.js";

export const orgSetRole = defineAction({
  name: "org.setRole",
  kind: "write",
  auth: "session",
  permission: "org.set-role",
  description:
    "Give a member exactly one role, in place of any they hold. To add or take away single roles, use roles.assign " +
    "and roles.unassign. You must hold every permission of the new role and of those they lose.",
  input: Schema.Struct({ userId: Schema.NonEmptyString, role: Schema.NonEmptyString }),
  output: Schema.Struct({ userId: Schema.String, role: Schema.String }),
  handler: function* (ctx, input) {
    const [person] = yield* ctx.db.select().from(member).where(eq(member.userId, input.userId));
    if (!person) return yield* notFound("Member", input.userId);
    const [wanted] = yield* ctx.db.select().from(role).where(eq(role.name, input.role));
    if (!wanted) return yield* notFound("Role", input.role);
    if (!wanted.managed && (yield* onlyAdmin(ctx.db, input.userId))) {
      return yield* conflict(`${input.userId} is the last admin`);
    }
    const grants = yield* ctx.db.select().from(rolePermission).where(eq(rolePermission.roleId, wanted.id));
    const missing = notHeld(yield* heldBy(ctx.db, ctx.actorId), [
      ...grants.map((grant) => grant.permission),
      ...(yield* heldBy(ctx.db, input.userId)),
    ]);
    if (missing.length > 0) {
      return yield* failure("forbidden", `You cannot change this role: you do not hold ${missing.join(", ")}`);
    }

    const current = yield* ctx.db.select().from(userRole).where(eq(userRole.userId, input.userId));
    if (current.length === 1 && current[0]?.roleId === wanted.id) {
      return { userId: input.userId, role: wanted.name };
    }
    yield* ctx.db.delete(userRole).where(eq(userRole.userId, input.userId));
    yield* ctx.db.insert(userRole).values({ userId: input.userId, roleId: wanted.id });
    return { userId: input.userId, role: wanted.name };
  },
});
