import type { Rules } from "../core/record-access.js";

/** Every table with access rules. The server reads this at start, to know the permissions they use. */
export const accessRules: readonly Rules[] = [];
