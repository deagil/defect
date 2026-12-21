import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { conflict, defineAction, notFound } from "../core/action.js";
import { err, ok } from "../core/result.js";
import type { ReadDb } from "../core/tracked-db.js";
import { member, permissionGrants, role, userRole } from "../db/platform-schema.js";
import { heldBy, notHeld } from "./roles.save.js";

/** Whether a managed role, such as admin, would have nobody left without this person. Locks those roles. */
export async function onlyAdmin(db: ReadDb, userId: string): Promise<boolean> {
  const managed = await db.select().from(role).where(eq(role.managed, true)).for("update");
  for (const each of managed) {
    const holders = await db.select().from(userRole).where(eq(userRole.roleId, each.id));
    if (holders.length === 1 && holders[0]?.userId === userId) return true;
  }
  return false;
}

export const orgRemoveMember = defineAction({
  name: "org.removeMember",
  kind: "write",
  auth: "session",
  permission: "org.remove-member",
  description:
    "Take someone out of the organisation, with their roles and direct grants. You can only remove a person whose " +
    "permissions you all hold, and not the last admin. Remove yourself to leave.",
  input: z.object({ userId: z.string().min(1) }),
  output: z.object({ userId: z.string() }),
  handler: async (ctx, input) => {
    const [person] = await ctx.db.select().from(member).where(eq(member.userId, input.userId));
    if (!person) return notFound("Member", input.userId);
    if (await onlyAdmin(ctx.db, input.userId)) return conflict(`${input.userId} is the last admin`);
    const missing = notHeld(await heldBy(ctx.db, ctx.actorId), await heldBy(ctx.db, input.userId));
    if (missing.length > 0) {
      return err("forbidden", `You cannot remove ${input.userId}: you do not hold ${missing.join(", ")}`);
    }

    // The database would remove these with the member. Doing it here puts each one in the change log.
    await ctx.db.delete(userRole).where(eq(userRole.userId, input.userId));
    await ctx.db.delete(permissionGrants).where(eq(permissionGrants.actorId, input.userId));
    await ctx.db.delete(member).where(and(eq(member.id, person.id), eq(member.userId, input.userId)));
    return ok({ userId: input.userId });
  },
});
