import { actionRegistry } from "../core/action.js";
import { errorsList } from "./errors.list.js";
import { healthGet } from "./health.get.js";
import { invoicesApprove } from "./invoices.approve.js";
import { invoicesMarkPaid } from "./invoices.mark-paid.js";
import { rolesAssign } from "./roles.assign.js";
import { rolesList } from "./roles.list.js";
import { rolesSave } from "./roles.save.js";
import { rolesUnassign } from "./roles.unassign.js";

export const actions = actionRegistry([
  errorsList,
  healthGet,
  invoicesApprove,
  invoicesMarkPaid,
  rolesAssign,
  rolesList,
  rolesSave,
  rolesUnassign,
]);
