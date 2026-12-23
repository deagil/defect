import {
  CheckIcon,
  ChevronRightIcon,
  CircleIcon,
  FileTextIcon,
  LoaderCircleIcon,
  PlugIcon,
  type LucideIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * Cards for what an assistant does, to show in the conversation in place of a line of text. The assistant
 * does not use them by itself: give one to an entry of the conversation when one of your app's actions has
 * something to show. Each takes plain values, and the gallery has them in every state.
 */

function Card({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cn("grid w-full gap-3 rounded-2xl border bg-card p-3 text-sm", className)}>{children}</div>;
}

type Option = { value: string; label: string; note?: string };

/** A question with answers to press. Once there is an answer it stays, and the others go. */
export function Choice({
  question,
  options,
  answer,
  onAnswer,
}: {
  question: string;
  options: Option[];
  answer?: string;
  onAnswer: (value: string) => void;
}) {
  const shown = answer === undefined ? options : options.filter(({ value }) => value === answer);
  return (
    <Card>
      <p className="font-medium">{question}</p>
      <ul className="grid gap-1.5">
        {shown.map(({ value, label, note }) => (
          <li key={value}>
            <button
              type="button"
              disabled={answer !== undefined}
              onClick={() => onAnswer(value)}
              className="flex w-full items-center gap-2 rounded-xl border px-3 py-2 text-left outline-none enabled:hover:bg-muted focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30 disabled:border-transparent disabled:bg-muted"
            >
              <span className="min-w-0 flex-1">
                {label}
                {note !== undefined && <span className="block text-muted-foreground">{note}</span>}
              </span>
              {answer === value && <CheckIcon className="size-4 shrink-0" />}
            </button>
          </li>
        ))}
      </ul>
    </Card>
  );
}

export type Task = { title: string; state: "waiting" | "running" | "done" };

const taskIcons: Record<Task["state"], ReactNode> = {
  waiting: <CircleIcon className="size-4 shrink-0 text-muted-foreground/60" />,
  running: <LoaderCircleIcon className="size-4 shrink-0 animate-spin" />,
  done: <CheckIcon className="size-4 shrink-0 text-muted-foreground" />,
};

/** What it plans to do, and how far it is. */
export function Tasks({ title, tasks }: { title: string; tasks: Task[] }) {
  const done = tasks.filter((task) => task.state === "done").length;
  return (
    <Card>
      <p className="flex justify-between gap-2 font-medium">
        {title}
        <span className="font-normal text-muted-foreground tabular-nums">
          {done} of {tasks.length}
        </span>
      </p>
      <ol className="grid gap-2">
        {tasks.map((task) => (
          <li
            key={task.title}
            className={cn("flex items-center gap-2", task.state === "done" && "text-muted-foreground line-through")}
          >
            {taskIcons[task.state]}
            {task.title}
            {task.state === "running" && <span className="sr-only">(now)</span>}
          </li>
        ))}
      </ol>
    </Card>
  );
}

/** One thing it made or found, with what can be done about it. */
function Line({
  icon: Icon,
  title,
  note,
  action,
}: {
  icon: LucideIcon;
  title: string;
  note: string;
  action: ReactNode;
}) {
  return (
    <Card className="flex items-center">
      <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-muted">
        <Icon className="size-4" />
      </span>
      <p className="min-w-0 flex-1">
        <span className="block truncate font-medium">{title}</span>
        <span className="block truncate text-muted-foreground">{note}</span>
      </p>
      {action}
    </Card>
  );
}

/** Something it did, that can be taken back. */
export function Receipt({ title, note, onUndo }: { title: string; note: string; onUndo?: () => void }) {
  const undo = onUndo && (
    <Button variant="ghost" size="sm" onClick={onUndo}>
      Undo
    </Button>
  );
  return <Line icon={CheckIcon} title={title} note={note} action={undo} />;
}

export function FileCard({ name, note, onOpen }: { name: string; note: string; onOpen: () => void }) {
  const open = (
    <Button variant="outline" size="sm" onClick={onOpen}>
      Open
    </Button>
  );
  return <Line icon={FileTextIcon} title={name} note={note} action={open} />;
}

/** It needs another service first. */
export function Connect({
  service,
  why,
  state,
  onConnect,
}: {
  service: string;
  why: string;
  state: "off" | "connecting" | "on";
  onConnect: () => void;
}) {
  const action =
    state === "on" ? (
      <span className="flex items-center gap-1 text-muted-foreground">
        <CheckIcon className="size-4" />
        Connected
      </span>
    ) : (
      <Button size="sm" disabled={state === "connecting"} onClick={onConnect}>
        {state === "connecting" && <LoaderCircleIcon data-icon="inline-start" className="animate-spin" />}
        {state === "connecting" ? "Connecting" : "Connect"}
      </Button>
    );
  return <Line icon={PlugIcon} title={service} note={why} action={action} />;
}

/** Records it found. Each opens. */
export function Found({
  title,
  records,
  onOpen,
}: {
  title: string;
  records: { id: string; name: string; note: string }[];
  onOpen: (id: string) => void;
}) {
  return (
    <Card className="gap-1 pb-1">
      <p className="font-medium">{title}</p>
      <ul className="-mx-2 divide-y">
        {records.map(({ id, name, note }) => (
          <li key={id}>
            <button
              type="button"
              onClick={() => onOpen(id)}
              className="flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/30"
            >
              <span className="min-w-0 flex-1 truncate">{name}</span>
              <span className="text-muted-foreground">{note}</span>
              <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground" />
            </button>
          </li>
        ))}
      </ul>
    </Card>
  );
}
