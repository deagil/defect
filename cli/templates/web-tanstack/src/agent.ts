import { createAgent, registerTools } from "@ui-sdk/react/agent";

export const agent = createAgent();

export function registerWebMcp(): () => void {
  return registerTools(agent, {
    allow: (step) => !step.confirm,
  });
}
