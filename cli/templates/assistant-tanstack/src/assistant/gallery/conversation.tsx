import { PlusIcon, XIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Avatar, type Mood } from "../avatar";
import { Ask, Changes, Composer, Conversation, Elsewhere, type Entry, Thinking, Welcome } from "../parts";

export const about = "The whole panel at the moments that matter, as it stands beside a page.";

const nothing = () => {};

function Panel({ mood = "idle", children, foot }: { mood?: Mood; children: ReactNode; foot?: ReactNode }) {
  return (
    <div className="flex h-120 w-full max-w-sm flex-col overflow-hidden rounded-2xl border bg-background text-sm">
      <div className="flex h-12 shrink-0 items-center gap-1 pr-2 pl-4">
        <Avatar mood={mood} className="mr-1" />
        <p className="flex-1 font-medium">Assistant</p>
        <Button variant="ghost" size="icon" aria-label="New conversation">
          <PlusIcon />
        </Button>
        <Button variant="ghost" size="icon" aria-label="Close the assistant">
          <XIcon />
        </Button>
      </div>
      {children}
      <div className="grid gap-2 p-3">
        {foot}
        <Composer busy={mood !== "idle"} onSend={nothing} onStop={nothing} />
      </div>
    </div>
  );
}

function Log({ entries, children }: { entries: Entry[]; children?: ReactNode }) {
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 py-2">
      <Conversation entries={entries} />
      {children}
    </div>
  );
}

const asked: Entry = { id: "1", type: "person", text: "Invite Grace to the project as an admin" };
const looked: Entry = { id: "2", type: "step", title: "Looked at the page", area: "page", state: "done" };

export function Empty() {
  return (
    <Panel>
      <Welcome suggestions={["What can I do on this page?", "Switch to dark mode"]} onPick={nothing} />
    </Panel>
  );
}

export function ThinkingItOver() {
  return (
    <Panel mood="thinking">
      <Log entries={[asked]}>
        <Thinking />
      </Log>
    </Panel>
  );
}

export function WorkingThePage() {
  return (
    <Panel mood="working">
      <Log
        entries={[asked, looked, { id: "3", type: "step", title: "Filling in Email", area: "page", state: "running" }]}
      />
    </Panel>
  );
}

export function WaitingForAYes() {
  return (
    <Panel mood="asking" foot={<Ask text="Press “Send the invitation”" takesFocus={false} answer={nothing} />}>
      <Log
        entries={[asked, looked, { id: "3", type: "step", title: "Filled in Email", area: "page", state: "done" }]}
      />
    </Panel>
  );
}

export function Finished() {
  return (
    <Panel foot={<Changes count={2} onUndo={nothing} onKeep={nothing} />}>
      <Log
        entries={[
          asked,
          looked,
          { id: "3", type: "step", title: "Filled in Email", area: "page", state: "done" },
          { id: "4", type: "assistant", text: "Grace’s address and role are filled in. Send it when you are ready." },
        ]}
      />
    </Panel>
  );
}

/** The tab it was working with is closed, or on another device. */
export function OnAnotherDevice() {
  return (
    <Panel mood="thinking" foot={<Elsewhere onContinue={nothing} />}>
      <Log entries={[asked, looked]} />
    </Panel>
  );
}
