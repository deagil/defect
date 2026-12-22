import type { Rules } from "../core/record-access.js";
import { invoiceAccess } from "./invoices.js";

/** Every table with access rules. The server reads this at start, to know the permissions they use. */
export const accessRules: readonly Rules[] = [invoiceAccess];
