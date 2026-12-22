import { and, eq } from "drizzle-orm";
import { Schema } from "effect";
import { conflict, defineAction, failure, notFound } from "../core/action.js";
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
  input: Schema.Struct({
    email: Schema.String.check(Schema.isPattern(/^[^\s@]+@[^\s@]+\.[^\s@]+$/)),
    role: Schema.optionalKey(Schema.NonEmptyString),
  }),
  output: Schema.Struct({ invitationId: Schema.String, email: Schema.String, role: Schema.String }),
  handler: function* (ctx, input) {
    const email = input.email.toLowerCase();
    const roleName = input.role ?? "member";
    const [found] = yield* ctx.db.select().from(role).where(eq(role.name, roleName));
    if (!found) return yield* notFound("Role", roleName);
    const grants = yield* ctx.db.select().from(rolePermission).where(eq(rolePermission.roleId, found.id));
    const missing = notHeld(
      yield* heldBy(ctx.db, ctx.actorId),
      grants.map((grant) => grant.permission),
    );
    if (missing.length > 0) {
      return yield* failure("forbidden", `You cannot give ${roleName}: you do not hold ${missing.join(", ")}`);
    }
    // ctx.db shows members of this organisation only, so this says nothing about other accounts.
    const [already] = yield* ctx.db.select({ id: user.id }).from(user).where(eq(user.email, email));
    if (already) return yield* conflict(`${email} is already a member`);

    yield* ctx.db
      .update(invitation)
      .set({ status: "canceled" })
      .where(and(eq(invitation.email, email), eq(invitation.status, "pending")));
    const [created] = yield* ctx.db.insert(invitation).values({
      email,
      role: found.name,
      status: "pending",
      inviterId: ctx.actorId,
    });
    return { invitationId: created?.id ?? "", email, role: found.name };
  },
});
