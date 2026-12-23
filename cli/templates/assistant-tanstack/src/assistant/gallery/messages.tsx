import { Conversation, type Entry, Thinking } from "../parts";

export const about = "What someone said, what the assistant answered, and what went wrong.";

function Entries({ entries }: { entries: Entry[] }) {
  return (
    <div className="flex w-full max-w-sm flex-col gap-3 text-sm">
      <Conversation entries={entries} />
    </div>
  );
}

export function Messages() {
  return (
    <Entries
      entries={[
        { id: "1", type: "person", text: "Which projects are late?" },
        { id: "2", type: "assistant", text: "Two are late: Spring launch, by four days, and Handbook, by one." },
        {
          id: "3",
          type: "person",
          text: "Write to both owners. Ask for a new date, and say that nobody minds if it is after the holidays.",
        },
      ]}
    />
  );
}

export function Problem() {
  return <Entries entries={[{ id: "1", type: "problem", text: "The assistant could not be reached. Try again." }]} />;
}

export function BeforeTheFirstWord() {
  return <Thinking />;
}
