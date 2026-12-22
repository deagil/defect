import type { RateLimit } from "./core/rate-limit.js";

/**
 * How many calls one person may make, over every action that has no `rateLimit` of its own. Calls
 * from people who are not signed in count for their IP address instead.
 */
export const rateLimit: RateLimit = { calls: 300, seconds: 60 };
