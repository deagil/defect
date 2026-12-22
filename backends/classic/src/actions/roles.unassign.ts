import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { conflict, defineAction, notFound } from "../core/action.js";
import { err, ok } from "../core/result.js";
import { role, rolePermission, userRole } from "../db/platform-schema.js";
import { heldBy, notHeld } from "./roles.save.js";

export const rolesUnassign = defineAction({
  name: "roles.unassign",
  kind: "write",
  auth: "session",
  permission: "roles.unassign",
  description:
    "Take a role from a person. You can only take a role whose permissions you all hold, " +
    "and not the managed admin role from its last holder.",
  input: z.object({ userId: z.string().min(1), role: z.string().min(1) }),
  output: z.object({ userId: z.string(), role: z.string(), removed: z.boolean() }),
  handler: async (ctx, input) => {
    // Locked, so two people cannot each remove one of the last two admins.
    const [found] = await ctx.db.select().from(role).where(eq(role.name, input.role)).for("update");
    if (!found) return notFound("Role", input.role);
    const grants = await ctx.db.select().from(rolePermission).where(eq(rolePermission.roleId, found.id));
    const missing = notHeld(
      await heldBy(ctx.db, ctx.actorId),
      grants.map((grant) => grant.permission),
    );
    if (missing.length > 0)
      return err("forbidden", `You cannot take ${input.role}: you do not hold ${missing.join(", ")}`);

    const holders = await ctx.db.select().from(userRole).where(eq(userRole.roleId, found.id));
    const holds = holders.some((holder) => holder.userId === input.userId);
    if (!holds) return ok({ userId: input.userId, role: found.name, removed: false });
    if (found.managed && holders.length === 1) return conflict(`${input.userId} is the last person with ${found.name}`);

    await ctx.db.delete(userRole).where(and(eq(userRole.userId, input.userId), eq(userRole.roleId, found.id)));
    return ok({ userId: input.userId, role: found.name, removed: true });
  },
});
