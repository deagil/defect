import { actionRegistry } from "../core/action.js";
import { errorsList } from "./errors.list.js";
import { healthGet } from "./health.get.js";
import { invoicesApprove } from "./invoices.approve.js";
import { invoicesCancel } from "./invoices.cancel.js";
import { invoicesList } from "./invoices.list.js";
import { invoicesMarkPaid } from "./invoices.mark-paid.js";
import { invoicesRecordProblem } from "./invoices.record-problem.js";
import { rolesAssign } from "./roles.assign.js";
import { rolesList } from "./roles.list.js";
import { rolesSave } from "./roles.save.js";
import { rolesUnassign } from "./roles.unassign.js";

export const actions = actionRegistry([
  errorsList,
  healthGet,
  invoicesApprove,
  invoicesCancel,
  invoicesList,
  invoicesMarkPaid,
  invoicesRecordProblem,
  rolesAssign,
  rolesList,
  rolesSave,
  rolesUnassign,
]);
