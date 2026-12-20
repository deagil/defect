import { callPort } from "../core/ports.js";

export type ClockPort = {
  nowIso: (idempotencyKey: string) => Promise<string>;
};

export const systemClock: ClockPort = {
  nowIso: (idempotencyKey) =>
    callPort({
      name: "clock.nowIso",
      deadlineMs: 1000,
      idempotencyKey,
      run: async () => new Date().toISOString(),
    }),
};
