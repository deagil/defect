import { and, eq } from "drizzle-orm";
import { Schema } from "effect";
import { defineAction } from "../core/action.js";
import { CurrentActor, Db } from "../core/context.js";
import { Conflict, Forbidden, NotFound, notFound } from "../core/failures.js";
import { permission } from "../core/record-access.js";
import { role, rolePermission, userRole } from "../db/platform-schema.js";
import { heldBy, notHeld } from "./roles.save.js";

export const rolesUnassign = defineAction({
  name: "roles.unassign",
  kind: "write",
  http: "DELETE /users/:userId/roles/:role",
  access: permission("roles.unassign"),
  mcp: "hidden",
  description:
    "Take a role from a person. You can only take a role whose permissions you all hold, " +
    "and not the managed admin role from its last holder.",
  input: Schema.Struct({ userId: Schema.NonEmptyString, role: Schema.NonEmptyString }),
  output: Schema.Struct({ userId: Schema.String, role: Schema.String, removed: Schema.Boolean }),
  errors: [Conflict, NotFound],
  handler: function* (input) {
    const db = yield* Db;
    const actor = yield* CurrentActor;
    // Locked, so two people cannot each remove one of the last two admins.
    const [found] = yield* db.select().from(role).where(eq(role.name, input.role)).for("update");
    if (!found) return yield* notFound("Role", input.role);
    const grants = yield* db.select().from(rolePermission).where(eq(rolePermission.roleId, found.id));
    const missing = notHeld(
      yield* heldBy(actor.id),
      grants.map((grant) => grant.permission),
    );
    if (missing.length > 0) {
      return yield* new Forbidden({ message: `You cannot take ${input.role}: you do not hold ${missing.join(", ")}` });
    }

    const holders = yield* db.select().from(userRole).where(eq(userRole.roleId, found.id));
    const holds = holders.some((holder) => holder.userId === input.userId);
    if (!holds) return { userId: input.userId, role: found.name, removed: false };
    if (found.managed && holders.length === 1) {
      return yield* new Conflict({ message: `${input.userId} is the last person with ${found.name}` });
    }

    yield* db.delete(userRole).where(and(eq(userRole.userId, input.userId), eq(userRole.roleId, found.id)));
    return { userId: input.userId, role: found.name, removed: true };
  },
});
