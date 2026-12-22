import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { defineAction, notFound } from "../core/action.js";
import { err, ok } from "../core/result.js";
import { role, rolePermission, user, userRole } from "../db/platform-schema.js";
import { heldBy, notHeld } from "./roles.save.js";

export const rolesAssign = defineAction({
  name: "roles.assign",
  kind: "write",
  auth: "session",
  permission: "roles.assign",
  description: "Give a person a role. You can only give a role whose permissions you all hold.",
  input: z.object({ userId: z.string().min(1), role: z.string().min(1) }),
  output: z.object({ userId: z.string(), role: z.string() }),
  handler: async (ctx, input) => {
    const [found] = await ctx.db.select().from(role).where(eq(role.name, input.role));
    if (!found) return notFound("Role", input.role);
    const [person] = await ctx.db.select({ id: user.id }).from(user).where(eq(user.id, input.userId));
    if (!person) return notFound("User", input.userId);
    const grants = await ctx.db.select().from(rolePermission).where(eq(rolePermission.roleId, found.id));
    const missing = notHeld(
      await heldBy(ctx.db, ctx.actorId),
      grants.map((grant) => grant.permission),
    );
    if (missing.length > 0)
      return err("forbidden", `You cannot give ${input.role}: you do not hold ${missing.join(", ")}`);

    const holds = and(eq(userRole.userId, person.id), eq(userRole.roleId, found.id));
    const [already] = await ctx.db.select().from(userRole).where(holds);
    if (!already) await ctx.db.insert(userRole).values({ userId: person.id, roleId: found.id });
    return ok({ userId: person.id, role: found.name });
  },
});
