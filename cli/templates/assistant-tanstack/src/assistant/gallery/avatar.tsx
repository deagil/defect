import { Avatar, type Mood } from "../avatar";

export const about = "The assistant’s face. It tells what the assistant is doing.";

const moods: Mood[] = ["idle", "thinking", "working", "asking"];

export function Moods() {
  return (
    <ul className="flex flex-wrap justify-center gap-6 text-sm">
      {moods.map((mood) => (
        <li key={mood} className="grid justify-items-center gap-2 capitalize">
          <Avatar mood={mood} className="size-10" />
          {mood}
        </li>
      ))}
    </ul>
  );
}

export function Sizes() {
  return (
    <div className="flex items-center gap-4">
      <Avatar />
      <Avatar className="size-8" />
      <Avatar className="size-14" />
    </div>
  );
}
