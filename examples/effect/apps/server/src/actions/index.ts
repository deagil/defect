import { actionRegistry } from "../core/action.js";
import { errorsList } from "./errors.list.js";
import { healthGet } from "./health.get.js";
import { invoicesApprove } from "./invoices.approve.js";
import { invoicesMarkPaid } from "./invoices.mark-paid.js";

export const actions = actionRegistry([errorsList, healthGet, invoicesApprove, invoicesMarkPaid]);
