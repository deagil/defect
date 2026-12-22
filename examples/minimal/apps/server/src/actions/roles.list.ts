import { asc } from "drizzle-orm";
import { z } from "zod";
import { defineAction } from "../core/action.js";
import { ok } from "../core/result.js";
import { permission, role, rolePermission, userRole } from "../db/platform-schema.js";

const Role = z.object({
  name: z.string(),
  description: z.string(),
  managed: z.boolean(),
  permissions: z.array(z.string()),
  holders: z.array(z.string()),
});

export const rolesList = defineAction({
  name: "roles.list",
  kind: "read",
  auth: "session",
  permission: "roles.read",
  description:
    "Every role with its permissions and the ids of the people who hold it, and every permission the actions " +
    "declare. A managed role follows the code and holds every permission.",
  input: z.object({}),
  output: z.object({ roles: z.array(Role), permissions: z.array(z.string()) }),
  handler: async (ctx) => {
    const roles = await ctx.db.select().from(role).orderBy(asc(role.name));
    const grants = await ctx.db.select().from(rolePermission).orderBy(asc(rolePermission.permission));
    const holders = await ctx.db.select().from(userRole).orderBy(asc(userRole.userId));
    const permissions = await ctx.db.select().from(permission).orderBy(asc(permission.name));
    return ok({
      roles: roles.map((each) => ({
        name: each.name,
        description: each.description,
        managed: each.managed,
        permissions: grants.filter((grant) => grant.roleId === each.id).map((grant) => grant.permission),
        holders: holders.filter((holder) => holder.roleId === each.id).map((holder) => holder.userId),
      })),
      permissions: permissions.map((each) => each.name),
    });
  },
});
