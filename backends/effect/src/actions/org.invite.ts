import { and, eq } from "drizzle-orm";
import { Schema } from "effect";
import { defineAction } from "../core/action.js";
import { CurrentActor, Db } from "../core/context.js";
import { Conflict, Forbidden, NotFound, notFound } from "../core/failures.js";
import { permission } from "../core/record-access.js";
import { invitation, role, rolePermission, user } from "../db/platform-schema.js";
// dstack:feature email
import { Outbox } from "../core/outbox.js";
import { organisation } from "../db/platform-schema.js";
import { invitation as invitationEmail } from "../emails/templates.js";
import { queueEmail } from "../workflows/send-email.workflow.js";
// dstack:end email
import { heldBy, notHeld } from "./roles.save.js";

export const orgInvite = defineAction({
  name: "org.invite",
  kind: "write",
  http: "POST /org/invitations",
  access: permission("org.invite"),
  mcp: "hidden",
  description:
    "Invite someone to the organisation by email, with the role they will hold. You can only give a role whose " +
    "permissions you all hold. An app that sends email sends them a link. Otherwise, give them the invitation id: " +
    "signed in with that address, they accept it with POST /api/auth/organization/accept-invitation. It lasts " +
    "seven days, and replaces any earlier one.",
  input: Schema.Struct({
    email: Schema.String.check(Schema.isPattern(/^[^\s@]+@[^\s@]+\.[^\s@]+$/)),
    role: Schema.optionalKey(Schema.NonEmptyString),
  }),
  output: Schema.Struct({ invitationId: Schema.String, email: Schema.String, role: Schema.String }),
  errors: [Conflict, NotFound],
  handler: function* (input) {
    const db = yield* Db;
    const actor = yield* CurrentActor;
    const email = input.email.toLowerCase();
    const roleName = input.role ?? "member";
    const [found] = yield* db.select().from(role).where(eq(role.name, roleName));
    if (!found) return yield* notFound("Role", roleName);
    const grants = yield* db.select().from(rolePermission).where(eq(rolePermission.roleId, found.id));
    const missing = notHeld(
      yield* heldBy(actor.id),
      grants.map((grant) => grant.permission),
    );
    if (missing.length > 0) {
      return yield* new Forbidden({ message: `You cannot give ${roleName}: you do not hold ${missing.join(", ")}` });
    }
    // `db` shows members of this organisation only, so this says nothing about other accounts.
    const [already] = yield* db.select({ id: user.id }).from(user).where(eq(user.email, email));
    if (already) return yield* new Conflict({ message: `${email} is already a member` });

    yield* db
      .update(invitation)
      .set({ status: "canceled" })
      .where(and(eq(invitation.email, email), eq(invitation.status, "pending")));
    const [created] = yield* db.insert(invitation).values({
      email,
      role: found.name,
      status: "pending",
      inviterId: actor.id,
    });
    const invitationId = created?.id ?? "";
    // dstack:feature email
    const [org] = yield* db.select({ name: organisation.name }).from(organisation);
    const [inviter] = yield* db.select({ name: user.name }).from(user).where(eq(user.id, actor.id));
    const { site } = yield* Outbox;
    const names = { organisation: org?.name ?? "", inviter: inviter?.name ?? "" };
    yield* queueEmail(`invitation:${invitationId}`, {
      to: email,
      ...invitationEmail({ site, id: invitationId, ...names }),
    });
    // dstack:end email
    return { invitationId, email, role: found.name };
  },
});
