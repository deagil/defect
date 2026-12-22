import { and, eq } from "drizzle-orm";
import { Effect, Schema } from "effect";
import { defineAction } from "../core/action.js";
import { CurrentActor, Db, ReadDb } from "../core/context.js";
import { Conflict, Forbidden, NotFound, notFound } from "../core/failures.js";
import { permission } from "../core/record-access.js";
import { member, permissionGrants, role, userRole } from "../db/platform-schema.js";
import { heldBy, notHeld } from "./roles.save.js";

/** Whether a managed role, such as admin, would have nobody left without this person. Locks those roles. */
export const onlyAdmin = Effect.fn("onlyAdmin")(function* (userId: string) {
  const db = yield* ReadDb;
  const managed = yield* db.select().from(role).where(eq(role.managed, true)).for("update");
  for (const each of managed) {
    const holders = yield* db.select().from(userRole).where(eq(userRole.roleId, each.id));
    if (holders.length === 1 && holders[0]?.userId === userId) return true;
  }
  return false;
});

export const orgRemoveMember = defineAction({
  name: "org.removeMember",
  kind: "write",
  http: "DELETE /org/members/:userId",
  access: permission("org.remove-member"),
  mcp: "hidden",
  description:
    "Take someone out of the organisation, with their roles and direct grants. You can only remove a person whose " +
    "permissions you all hold, and not the last admin. Remove yourself to leave.",
  input: Schema.Struct({ userId: Schema.NonEmptyString }),
  output: Schema.Struct({ userId: Schema.String }),
  errors: [Conflict, NotFound],
  handler: function* (input) {
    const db = yield* Db;
    const actor = yield* CurrentActor;
    const [person] = yield* db.select().from(member).where(eq(member.userId, input.userId));
    if (!person) return yield* notFound("Member", input.userId);
    if (yield* onlyAdmin(input.userId)) return yield* new Conflict({ message: `${input.userId} is the last admin` });
    const missing = notHeld(yield* heldBy(actor.id), yield* heldBy(input.userId));
    if (missing.length > 0) {
      return yield* new Forbidden({
        message: `You cannot remove ${input.userId}: you do not hold ${missing.join(", ")}`,
      });
    }

    // The database would remove these with the member. Doing it here puts each one in the change log.
    yield* db.delete(userRole).where(eq(userRole.userId, input.userId));
    yield* db.delete(permissionGrants).where(eq(permissionGrants.actorId, input.userId));
    yield* db.delete(member).where(and(eq(member.id, person.id), eq(member.userId, input.userId)));
    return { userId: input.userId };
  },
});
