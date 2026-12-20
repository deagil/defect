"use client";

import { createAgent, registerTools } from "@ui-sdk/react/agent";
import { useEffect } from "react";

const agent = createAgent();

/** Lets a browser agent use this page's components. Steps that ask for confirmation are left to the person. */
export function WebMcp() {
  useEffect(() => registerTools(agent, { allow: (step) => !step.confirm }), []);
  return null;
}
