import { eq } from "drizzle-orm";
import { z } from "zod";
import { conflict, defineAction, notFound } from "../core/action.js";
import { err, ok } from "../core/result.js";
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
  input: z.object({ userId: z.string().min(1), role: z.string().min(1) }),
  output: z.object({ userId: z.string(), role: z.string() }),
  handler: async (ctx, input) => {
    const [person] = await ctx.db.select().from(member).where(eq(member.userId, input.userId));
    if (!person) return notFound("Member", input.userId);
    const [wanted] = await ctx.db.select().from(role).where(eq(role.name, input.role));
    if (!wanted) return notFound("Role", input.role);
    if (!wanted.managed && (await onlyAdmin(ctx.db, input.userId))) {
      return conflict(`${input.userId} is the last admin`);
    }
    const grants = await ctx.db.select().from(rolePermission).where(eq(rolePermission.roleId, wanted.id));
    const missing = notHeld(await heldBy(ctx.db, ctx.actorId), [
      ...grants.map((grant) => grant.permission),
      ...(await heldBy(ctx.db, input.userId)),
    ]);
    if (missing.length > 0) {
      return err("forbidden", `You cannot change this role: you do not hold ${missing.join(", ")}`);
    }

    const current = await ctx.db.select().from(userRole).where(eq(userRole.userId, input.userId));
    if (current.length === 1 && current[0]?.roleId === wanted.id) {
      return ok({ userId: input.userId, role: wanted.name });
    }
    await ctx.db.delete(userRole).where(eq(userRole.userId, input.userId));
    await ctx.db.insert(userRole).values({ userId: input.userId, roleId: wanted.id });
    return ok({ userId: input.userId, role: wanted.name });
  },
});
