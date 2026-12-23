import { createAgent, registerTools } from "@ui-sdk/react/agent";
import { useEffect } from "react";
// defect:feature shell
import { registerCommands } from "@/shell/commands";
// defect:end shell

const agent = createAgent();

/** Lets a browser agent use this page's components. Steps that ask for confirmation are left to the person. */
export function WebMcp() {
  useEffect(() => registerTools(agent, { allow: (step) => !step.confirm }), []);
  // defect:feature shell
  useEffect(() => registerCommands(), []);
  // defect:end shell
  return null;
}
