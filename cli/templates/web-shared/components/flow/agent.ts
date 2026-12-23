"use client";

import { definePrimitive } from "@ui-sdk/core";
import { createParts } from "@ui-sdk/react/primitive";
import type { FlowHandle, FlowView } from "./types";

/**
 * Puts a flow among the components that agents see (components/web-mcp.tsx): the question on screen, and
 * the same four steps a person can take.
 */
const flow = definePrimitive({
  name: "flow",
  options: { view: "value", handle: "value" },
  controlled: ["view"],
  state: (options: { view: FlowView | null; handle: FlowHandle }) => ({ view: options.view }),
  sync: (options) => ({ view: options.view }),
  api: (context) => ({
    answer: (value: unknown) => context.options().handle.answer(value),
    next: () => context.options().handle.next(),
    skip: () => context.options().handle.skip(),
    back: () => context.options().handle.back(),
  }),
  slots: (slot) => ({ root: slot({ attrs: () => ({ role: "group" }) }) }),
  agent: { actions: ["answer", "next", "skip", "back"] },
});

export const { Root: FlowForAgents } = createParts(flow, { root: "div" });
