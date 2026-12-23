import { useEffect, useState } from "react";
import { type Step, Steps } from "../steps";

export const about = "What the assistant does, on one line that opens. Its icons are in step-icon.tsx.";

const listed: Step = {
  id: "1",
  type: "step",
  title: "Listed files",
  area: "files",
  state: "done",
  input: { limit: 20 },
  output: {
    files: [
      { name: "Launch plan.pdf", sizeBytes: 240_000, createdAt: "2026-12-21T09:30:00Z" },
      { name: "Budget.xlsx", sizeBytes: 18_000, createdAt: "2026-12-18T16:05:00Z" },
    ],
  },
};
const roles: Step = { id: "2", type: "step", title: "Listed roles", area: "roles", state: "done", output: ["Admin"] };
const filled: Step = { id: "3", type: "step", title: "Filled in Email", area: "page", state: "done" };
const opened: Step = { id: "4", type: "step", title: "Opened a page", area: "command", state: "done" };

function Example({ steps, open = false }: { steps: Step[]; open?: boolean }) {
  return (
    <div className="w-full max-w-sm text-sm">
      <Steps steps={steps} defaultOpen={open} />
    </div>
  );
}

const live: Step[] = [
  { ...listed, title: "Listing files" },
  { ...roles, title: "Listing roles" },
  { ...filled, title: "Filling in Email" },
];

/** The line says what it is doing now. */
export function AtWork() {
  const [at, setAt] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setAt((was) => (was + 1) % live.length), 1800);
    return () => clearInterval(timer);
  }, []);
  const steps = [listed, roles, filled].slice(0, at);
  const now = live[at];
  return <Example steps={now ? [...steps, { ...now, id: "now", state: "running" }] : steps} />;
}

export function Done() {
  return <Example steps={[listed, roles, filled]} />;
}

export function ManyDone() {
  return <Example steps={[listed, roles, filled, opened]} />;
}

/** Each action opens to what it was asked and what it got back. */
export function Opened() {
  return <Example open steps={[listed, roles, filled, { ...opened, title: "Opening a page", state: "failed" }]} />;
}

/** It asks before an action that writes, and tells what went wrong in words. */
export function Unfinished() {
  const refused: Step = {
    id: "1",
    type: "step",
    title: "Inviting someone",
    area: "org",
    state: "refused",
    writes: true,
    input: { email: "grace@example.com", role: "Admin" },
  };
  const failed: Step = {
    ...refused,
    id: "2",
    title: "Deleting a file",
    area: "files",
    state: "failed",
    input: { name: "Budget.xlsx" },
    output: "Only whoever added the file can delete it",
  };
  return <Example open steps={[refused, failed]} />;
}

export function OnlyOne() {
  return <Example steps={[listed]} />;
}
