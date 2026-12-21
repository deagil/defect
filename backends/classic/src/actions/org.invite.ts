import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { conflict, defineAction, notFound } from "../core/action.js";
import { err, ok } from "../core/result.js";
import { invitation, role, rolePermission, user } from "../db/platform-schema.js";
import { heldBy, notHeld } from "./roles.save.js";

export const orgInvite = defineAction({
  name: "org.invite",
  kind: "write",
  auth: "session",
  permission: "org.invite",
  description:
    "Invite someone to the organisation by email, with the role they will hold. You can only give a role whose " +
    "permissions you all hold. Send them the invitation id: signed in with that address, they accept it with " +
    "POST /api/auth/organization/accept-invitation. It lasts seven days, and replaces any earlier one.",
  input: z.object({ email: z.email(), role: z.string().min(1).optional() }),
  output: z.object({ invitationId: z.string(), email: z.string(), role: z.string() }),
  handler: async (ctx, input) => {
    const email = input.email.toLowerCase();
    const roleName = input.role ?? "member";
    const [found] = await ctx.db.select().from(role).where(eq(role.name, roleName));
    if (!found) return notFound("Role", roleName);
    const grants = await ctx.db.select().from(rolePermission).where(eq(rolePermission.roleId, found.id));
    const missing = notHeld(
      await heldBy(ctx.db, ctx.actorId),
      grants.map((grant) => grant.permission),
    );
    if (missing.length > 0) {
      return err("forbidden", `You cannot give ${roleName}: you do not hold ${missing.join(", ")}`);
    }
    // ctx.db shows members of this organisation only, so this says nothing about other accounts.
    const [already] = await ctx.db.select({ id: user.id }).from(user).where(eq(user.email, email));
    if (already) return conflict(`${email} is already a member`);

    await ctx.db
      .update(invitation)
      .set({ status: "canceled" })
      .where(and(eq(invitation.email, email), eq(invitation.status, "pending")));
    const [created] = await ctx.db.insert(invitation).values({
      email,
      role: found.name,
      status: "pending",
      inviterId: ctx.actorId,
    });
    return ok({ invitationId: created?.id ?? "", email, role: found.name });
  },
});
