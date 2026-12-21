import { actionRegistry } from "../core/action.js";
import { errorsList } from "./errors.list.js";
import { healthGet } from "./health.get.js";
// dstack:multi-tenant
import { orgInvite } from "./org.invite.js";
import { orgRemoveMember } from "./org.remove-member.js";
import { orgSetRole } from "./org.set-role.js";
// dstack:end multi-tenant
import { rolesAssign } from "./roles.assign.js";
import { rolesList } from "./roles.list.js";
import { rolesSave } from "./roles.save.js";
import { rolesUnassign } from "./roles.unassign.js";

// dstack:multi-tenant
export const actions = actionRegistry([
  errorsList,
  healthGet,
  orgInvite,
  orgRemoveMember,
  orgSetRole,
  rolesAssign,
  rolesList,
  rolesSave,
  rolesUnassign,
]);
// dstack:end multi-tenant
// dstack:single-tenant
// export const actions = actionRegistry([errorsList, healthGet, rolesAssign, rolesList, rolesSave, rolesUnassign]);
// dstack:end single-tenant
