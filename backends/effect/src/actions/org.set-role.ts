import { eq } from "drizzle-orm";
import { Schema } from "effect";
import { defineAction } from "../core/action.js";
import { CurrentActor, Db } from "../core/context.js";
import { Conflict, Forbidden, NotFound, notFound } from "../core/failures.js";
import { permission } from "../core/record-access.js";
import { member, role, rolePermission, userRole } from "../db/platform-schema.js";
import { onlyAdmin } from "./org.remove-member.js";
import { heldBy, notHeld } from "./roles.save.js";

export const orgSetRole = defineAction({
  name: "org.setRole",
  kind: "write",
  http: "PUT /org/members/:userId/role",
  access: permission("org.set-role"),
  mcp: "hidden",
  description:
    "Give a member exactly one role, in place of any they hold. To add or take away single roles, use roles.assign " +
    "and roles.unassign. You must hold every permission of the new role and of those they lose.",
  input: Schema.Struct({ userId: Schema.NonEmptyString, role: Schema.NonEmptyString }),
  output: Schema.Struct({ userId: Schema.String, role: Schema.String }),
  errors: [Conflict, NotFound],
  handler: function* (input) {
    const db = yield* Db;
    const actor = yield* CurrentActor;
    const [person] = yield* db.select().from(member).where(eq(member.userId, input.userId));
    if (!person) return yield* notFound("Member", input.userId);
    const [wanted] = yield* db.select().from(role).where(eq(role.name, input.role));
    if (!wanted) return yield* notFound("Role", input.role);
    if (!wanted.managed && (yield* onlyAdmin(input.userId))) {
      return yield* new Conflict({ message: `${input.userId} is the last admin` });
    }
    const grants = yield* db.select().from(rolePermission).where(eq(rolePermission.roleId, wanted.id));
    const missing = notHeld(yield* heldBy(actor.id), [
      ...grants.map((grant) => grant.permission),
      ...(yield* heldBy(input.userId)),
    ]);
    if (missing.length > 0) {
      return yield* new Forbidden({ message: `You cannot change this role: you do not hold ${missing.join(", ")}` });
    }

    const current = yield* db.select().from(userRole).where(eq(userRole.userId, input.userId));
    if (current.length === 1 && current[0]?.roleId === wanted.id) {
      return { userId: input.userId, role: wanted.name };
    }
    yield* db.delete(userRole).where(eq(userRole.userId, input.userId));
    yield* db.insert(userRole).values({ userId: input.userId, roleId: wanted.id });
    return { userId: input.userId, role: wanted.name };
  },
});
