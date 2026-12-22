import { and, eq } from "drizzle-orm";
import { Schema } from "effect";
import { defineAction } from "../core/action.js";
import { CurrentActor, Db } from "../core/context.js";
import { Forbidden, NotFound, notFound } from "../core/failures.js";
import { permission } from "../core/record-access.js";
import { role, rolePermission, user, userRole } from "../db/platform-schema.js";
import { heldBy, notHeld } from "./roles.save.js";

export const rolesAssign = defineAction({
  name: "roles.assign",
  kind: "write",
  http: "POST /users/:userId/roles",
  access: permission("roles.assign"),
  mcp: "hidden",
  description: "Give a person a role. You can only give a role whose permissions you all hold.",
  input: Schema.Struct({ userId: Schema.NonEmptyString, role: Schema.NonEmptyString }),
  output: Schema.Struct({ userId: Schema.String, role: Schema.String }),
  errors: [NotFound],
  handler: function* (input) {
    const db = yield* Db;
    const actor = yield* CurrentActor;
    const [found] = yield* db.select().from(role).where(eq(role.name, input.role));
    if (!found) return yield* notFound("Role", input.role);
    const [person] = yield* db.select({ id: user.id }).from(user).where(eq(user.id, input.userId));
    if (!person) return yield* notFound("User", input.userId);
    const grants = yield* db.select().from(rolePermission).where(eq(rolePermission.roleId, found.id));
    const missing = notHeld(
      yield* heldBy(actor.id),
      grants.map((grant) => grant.permission),
    );
    if (missing.length > 0) {
      return yield* new Forbidden({ message: `You cannot give ${input.role}: you do not hold ${missing.join(", ")}` });
    }

    const holds = and(eq(userRole.userId, person.id), eq(userRole.roleId, found.id));
    const [already] = yield* db.select().from(userRole).where(holds);
    if (!already) yield* db.insert(userRole).values({ userId: person.id, roleId: found.id });
    return { userId: person.id, role: found.name };
  },
});
