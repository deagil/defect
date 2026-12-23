import type { ReactNode } from "react";
import { Ask, Changes, Elsewhere, Tucked } from "../parts";

export const about = "Where the assistant waits for the person. It asks before it saves, sends or removes anything.";

const nothing = () => {};
const Wide = ({ children }: { children: ReactNode }) => <div className="w-full max-w-sm text-sm">{children}</div>;

export function Allow() {
  return (
    <Wide>
      <Ask text="Press “Delete my account”" takesFocus={false} answer={nothing} />
    </Wide>
  );
}

/** For one of the app's actions, with what it will be given. */
export function AllowAnAction() {
  const input = { email: "grace@example.com", role: "Admin", expiresAt: "2027-01-06" };
  return (
    <Wide>
      <Ask text="Invites someone to the organisation" input={input} takesFocus={false} answer={nothing} />
    </Wide>
  );
}

/** What it filled in can be put back until the person keeps it. */
export function KeepOrUndo() {
  return (
    <Wide>
      <Changes count={3} onUndo={nothing} onKeep={nothing} />
    </Wide>
  );
}

export function ContinueHere() {
  return (
    <Wide>
      <Elsewhere onContinue={nothing} />
    </Wide>
  );
}

/** On a phone, this is all there is of the panel while the page is being worked. */
export function OnAPhone() {
  return (
    <Wide>
      <div className="rounded-full border shadow-lg">
        <Tucked step="Filling in Email" onStop={nothing} />
      </div>
    </Wide>
  );
}
