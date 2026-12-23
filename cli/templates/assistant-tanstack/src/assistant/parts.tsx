import { ArrowUpIcon, LoaderCircleIcon, SquareIcon } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { usePhone } from "@/shell/media";
import { Fields } from "./fields";
import type { Question } from "./question";
import { type Step, Steps } from "./steps";

/**
 * How the conversation looks. Nothing here knows of the server or the page, so the gallery can show every
 * part in every state. What they do is in panel.tsx.
 */

export type Entry = Step | { id: string; type: "person" | "assistant" | "problem"; text: string };

/** The conversation so far. Steps with nothing said between them are shown as one. */
export function Conversation({ entries }: { entries: Entry[] }) {
  const runs: (Step[] | Exclude<Entry, Step>)[] = [];
  for (const entry of entries) {
    const last = runs.at(-1);
    if (entry.type !== "step") runs.push(entry);
    else if (Array.isArray(last)) last.push(entry);
    else runs.push([entry]);
  }
  return runs.map((run) =>
    Array.isArray(run) ? <Steps key={run[0]?.id} steps={run} /> : <Said key={run.id} entry={run} />,
  );
}

/** What someone said, or what went wrong. */
function Said({ entry }: { entry: Exclude<Entry, Step> }) {
  if (entry.type === "problem") return <p className="text-destructive">{entry.text}</p>;
  const own = entry.type === "person";
  return (
    <p
      className={cn(
        "leading-relaxed wrap-break-word whitespace-pre-wrap",
        own && "max-w-[85%] self-end rounded-3xl bg-secondary px-4 py-2 text-secondary-foreground",
      )}
    >
      {own && <span className="sr-only">You: </span>}
      {entry.text}
    </p>
  );
}

export function Thinking() {
  return <p className="animate-pulse text-muted-foreground">Thinking…</p>;
}

/** What is there before anyone has said anything. */
export function Welcome({ suggestions, onPick }: { suggestions: string[]; onPick: (suggestion: string) => void }) {
  return (
    <div className="flex flex-1 flex-col justify-end gap-3 overflow-y-auto px-4">
      <p className="text-muted-foreground">
        Ask about this page, or say what you want done. It asks before it saves, sends or removes anything.
      </p>
      <ul className="grid justify-items-start gap-2">
        {suggestions.map((suggestion) => (
          <li key={suggestion}>
            <Button variant="outline" size="sm" onClick={() => onPick(suggestion)}>
              {suggestion}
            </Button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The assistant waits here for a yes. On a phone it is at the top, because forms come up from the bottom. */
export function Ask({
  text,
  input,
  answer,
  takesFocus = true,
}: Omit<Question, "id"> & {
  /** Whether the keyboard goes to the question when it appears. */
  takesFocus?: boolean;
}) {
  const id = useId();
  const heading = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (takesFocus) heading.current?.focus();
  }, [takesFocus]);
  return (
    <div role="group" aria-labelledby={id} className="grid gap-2 rounded-2xl border p-3">
      <p ref={heading} id={id} tabIndex={-1} className="font-medium outline-none">
        Allow this? <span className="font-normal">{text}</span>
      </p>
      <Fields value={input} everything />
      <div className="flex justify-end gap-2">
        <Button variant="outline" size="sm" onClick={() => answer(false)}>
          Don’t allow
        </Button>
        <Button size="sm" onClick={() => answer(true)}>
          Allow
        </Button>
      </div>
    </div>
  );
}

/** The assistant wants to do something on the page, and the tab it was working with is closed or on another device. */
export function Elsewhere({ onContinue }: { onContinue: () => void }) {
  return (
    <div className="flex items-center gap-2 rounded-2xl border py-1.5 pr-1.5 pl-3">
      <p className="flex-1">The next step needs an open page.</p>
      <Button size="sm" onClick={onContinue}>
        Continue here
      </Button>
    </div>
  );
}

export function Changes({ count, onUndo, onKeep }: { count: number; onUndo: () => void; onKeep: () => void }) {
  return (
    <div className="flex items-center gap-2 rounded-2xl border py-1.5 pr-1.5 pl-3">
      <p className="flex-1">{count === 1 ? "1 value changed" : `${count} values changed`}</p>
      <Button variant="ghost" size="sm" onClick={onUndo}>
        Undo
      </Button>
      <Button variant="secondary" size="sm" onClick={onKeep}>
        Keep
      </Button>
    </div>
  );
}

export function Composer({
  busy,
  takesFocus = false,
  onSend,
  onStop,
}: {
  busy: boolean;
  takesFocus?: boolean;
  onSend: (text: string) => void;
  onStop: () => void;
}) {
  const phone = usePhone();
  const [text, setText] = useState("");
  const field = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (takesFocus) field.current?.focus();
  }, [takesFocus]);
  const submit = () => {
    if (busy || text.trim() === "") return;
    setText("");
    onSend(text);
  };
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
      className="flex items-end gap-1 rounded-3xl border bg-input/30 p-1 focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/30"
    >
      <textarea
        ref={field}
        aria-label="Message the assistant"
        placeholder="Ask or tell it what to do"
        rows={1}
        value={text}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          // On a phone, Return is the only way to a new line. While a word is being composed, it picks the word.
          if (event.key !== "Enter" || event.shiftKey || phone || event.nativeEvent.isComposing) return;
          event.preventDefault();
          submit();
        }}
        className="field-sizing-content max-h-40 min-w-0 flex-1 resize-none bg-transparent px-3 py-1.5 text-base outline-none sm:text-sm"
      />
      {busy ? (
        <Button type="button" size="icon" className="rounded-full" aria-label="Stop" onClick={onStop}>
          <SquareIcon className="fill-current" />
        </Button>
      ) : (
        <Button type="submit" size="icon" className="rounded-full" aria-label="Send" disabled={text.trim() === ""}>
          <ArrowUpIcon />
        </Button>
      )}
    </form>
  );
}

/** What is left of the panel on a phone while the assistant works the page. */
export function Tucked({ step, onStop }: { step: string | undefined; onStop: () => void }) {
  return (
    <div className="flex items-center gap-2 py-1.5 pr-1.5 pl-4">
      <LoaderCircleIcon className="size-4 shrink-0 animate-spin" />
      <p role="status" className="min-w-0 flex-1 truncate">
        {step ?? "Working"}
      </p>
      <Button size="sm" variant="secondary" onClick={onStop}>
        Stop
      </Button>
    </div>
  );
}
