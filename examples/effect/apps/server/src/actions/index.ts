import { actionRegistry } from "../core/action.js";
import { healthGet } from "./health.get.js";
import { invoicesApprove } from "./invoices.approve.js";
import { invoicesMarkPaid } from "./invoices.mark-paid.js";

export const actions = actionRegistry([healthGet, invoicesApprove, invoicesMarkPaid]);
