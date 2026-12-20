import { callPort } from "../core/ports.js";

export const systemClock = {
  nowIso: (idempotencyKey: string) =>
    callPort({
      name: "clock.nowIso",
      deadlineMs: 1000,
      idempotencyKey,
      run: async () => new Date().toISOString(),
    }),
};
