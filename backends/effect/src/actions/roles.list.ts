import { asc } from "drizzle-orm";
import { Schema } from "effect";
import { defineAction } from "../core/action.js";
import { ReadDb } from "../core/context.js";
import { permission as holding } from "../core/record-access.js";
import { permission, role, rolePermission, userRole } from "../db/platform-schema.js";

const Role = Schema.Struct({
  name: Schema.String,
  description: Schema.String,
  managed: Schema.Boolean,
  permissions: Schema.Array(Schema.String),
  holders: Schema.Array(Schema.String),
});

export const rolesList = defineAction({
  name: "roles.list",
  kind: "read",
  http: "GET /roles",
  access: holding("roles.read"),
  label: { running: "Listing roles", done: "Listed roles" },
  description:
    "Every role with its permissions and the ids of the people who hold it, and every permission the actions " +
    "declare. A managed role follows the code and holds every permission.",
  // Everyone's ids are in it, and no input makes it smaller.
  maxResultBytes: 1024 * 1024,
  input: Schema.Struct({}),
  output: Schema.Struct({ roles: Schema.Array(Role), permissions: Schema.Array(Schema.String) }),
  handler: function* () {
    const db = yield* ReadDb;
    const roles = yield* db.select().from(role).orderBy(asc(role.name));
    const grants = yield* db.select().from(rolePermission).orderBy(asc(rolePermission.permission));
    const holders = yield* db.select().from(userRole).orderBy(asc(userRole.userId));
    const permissions = yield* db.select().from(permission).orderBy(asc(permission.name));
    return {
      roles: roles.map((each) => ({
        name: each.name,
        description: each.description,
        managed: each.managed,
        permissions: grants.filter((grant) => grant.roleId === each.id).map((grant) => grant.permission),
        holders: holders.filter((holder) => holder.roleId === each.id).map((holder) => holder.userId),
      })),
      permissions: permissions.map((each) => each.name),
    };
  },
});
