import { type ReactNode, useState } from "react";
import { Choice, Connect, FileCard, Found, Receipt, Tasks } from "../cards";

export const about =
  "For what your app’s actions have to show. The assistant answers in text until you use them in its conversation.";

const nothing = () => {};
const Wide = ({ children }: { children: ReactNode }) => (
  <div className="grid w-full max-w-sm gap-3 text-sm">{children}</div>
);

/** Press an answer to see it settle. */
export function Question() {
  const [answer, setAnswer] = useState<string>();
  return (
    <Wide>
      <Choice
        question="Who should see the report?"
        options={[
          { value: "team", label: "My team", note: "Three people" },
          { value: "all", label: "Everyone" },
        ]}
        onAnswer={setAnswer}
        {...(answer === undefined ? {} : { answer })}
      />
    </Wide>
  );
}

export function Plan() {
  return (
    <Wide>
      <Tasks
        title="Close the month"
        tasks={[
          { title: "Match the payments", state: "done" },
          { title: "Write to late customers", state: "running" },
          { title: "Make the report", state: "waiting" },
        ]}
      />
    </Wide>
  );
}

export function Records() {
  return (
    <Wide>
      <Found
        title="Late projects"
        onOpen={nothing}
        records={[
          { id: "1", name: "Spring launch", note: "4 days" },
          { id: "2", name: "Handbook", note: "1 day" },
        ]}
      />
    </Wide>
  );
}

export function Done() {
  return (
    <Wide>
      <Receipt title="Invited Grace Hopper" note="As an admin" onUndo={nothing} />
      <Receipt title="Sent the report" note="To three people" />
    </Wide>
  );
}

export function File() {
  return (
    <Wide>
      <FileCard name="December report.pdf" note="PDF, 240 KB" onOpen={nothing} />
    </Wide>
  );
}

export function Service() {
  return (
    <Wide>
      {(["off", "connecting", "on"] as const).map((state) => (
        <Connect key={state} service="Calendar" why="To find a free hour" state={state} onConnect={nothing} />
      ))}
    </Wide>
  );
}
