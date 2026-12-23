import { bindPersistentLayer } from "@ui-sdk/core";
import { ArrowUpIcon, CheckIcon, LoaderCircleIcon, PlusIcon, SparklesIcon, SquareIcon, XIcon } from "lucide-react";
import {
  type ComponentProps,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from "react";
import { Button } from "@/components/ui/button";
import { useSession } from "@/shell/session";
import { cn } from "@/lib/utils";
import { defineCommand, runCommand, useCommands } from "@/shell/commands";
import { usePhone, useWide } from "@/shell/media";
import { stored } from "@/shell/stored";
import { useShortcut } from "@ui-sdk/react/shortcuts";
import {
  continueAs,
  continueHere,
  type Entry,
  keepChanges,
  keepUp,
  send,
  startAgain,
  stop,
  undoChanges,
  useConversation,
} from "./conversation";
import { type Question, useQuestion } from "./question";

const NARROWEST = 300;
const WIDEST = 640;
const USUAL = 380;
const STEP = 16;

/** Shown while there is no conversation. Put what people of your app ask for here. */
const SUGGESTIONS = ["What can I do on this page?", "What can you do for me?", "Switch to dark mode"];

const panelStates = ["open", "closed"] as const;
type PanelState = (typeof panelStates)[number];
const isPanelState = (value: string): value is PanelState => panelStates.some((each) => each === value);
const panel = stored<PanelState>("assistant", "closed", isPanelState);

const between = (width: number): number => Math.min(WIDEST, Math.max(NARROWEST, width));
const isWidth = (value: string): value is `${number}` => /^\d+$/.test(value);
const width = stored<`${number}`>("assistant-width", `${USUAL}`, isWidth);
const resize = (next: number): void => width.set(`${between(Math.round(next))}`);

const toggle = () => void runCommand("ui.assistant");

/**
 * The assistant, beside every page. With enough room it has a column of its own, with less it slides
 * over the page, and on a phone it comes up from the bottom and makes way while it works the page.
 */
export function Assistant() {
  const person = useSession().data?.user.id;
  const open = panel.use() === "open";
  const [asked, setAsked] = useState(false);
  useEffect(() => {
    if (person !== undefined) void continueAs(person);
  }, [person]);
  useCommands([
    defineCommand({
      name: "ui.assistant",
      title: "Open or close the assistant",
      description: "Opens the assistant beside the page, or closes it. Without a state, it switches.",
      fields: { state: { description: "How it should be", options: () => panelStates, optional: true } },
      run: ({ state }) => {
        const other: PanelState = panel.get() === "open" ? "closed" : "open";
        const next = state !== undefined && isPanelState(state) ? state : other;
        setAsked(next === "open");
        panel.set(next);
      },
    }),
  ]);
  useShortcut("mod+j", toggle);
  if (!open) return <Opener />;
  return <Panel takesFocus={asked} />;
}

function Opener() {
  const { busy } = useConversation();
  return (
    <Button
      size="icon-lg"
      aria-label="Assistant"
      data-agent-hidden
      onClick={toggle}
      className="fixed right-4 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-30 rounded-full shadow-lg sm:bottom-4"
    >
      {busy ? <LoaderCircleIcon className="animate-spin" /> : <SparklesIcon />}
    </Button>
  );
}

/**
 * Above any dialog of the page, and still usable while one is open. The assistant fills in forms that
 * are in dialogs, and the person has to be able to answer it.
 */
function AboveDialogs({ className, ...props }: ComponentProps<"aside">) {
  const layer = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!layer.current) return undefined;
    layer.current.showPopover();
    return bindPersistentLayer(layer.current);
  }, []);
  return (
    <aside
      ref={layer}
      popover="manual"
      aria-label="Assistant"
      data-agent-hidden
      // The browser gives a popover a box of its own, which this takes off.
      className={cn(
        "inset-auto m-0 h-auto max-h-none max-w-none border-0 bg-background p-0 text-sm text-foreground",
        className,
      )}
      {...props}
    />
  );
}

function Panel({ takesFocus }: { takesFocus: boolean }) {
  const { entries, busy, onPage, changes, approval, elsewhere } = useConversation();
  const asked = useQuestion();
  const question = asked ?? approval;
  useEffect(keepUp, []);
  const wide = useWide();
  const phone = usePhone();
  const chosen = between(Number(width.use()));
  if (phone && question) {
    return (
      <AboveDialogs className="fixed inset-x-3 top-[max(0.75rem,env(safe-area-inset-top))] w-auto rounded-2xl shadow-2xl">
        <Ask key={question.id} {...question} />
      </AboveDialogs>
    );
  }
  if (phone && onPage) return <Tucked entries={entries} />;
  return (
    <>
      {/* Notices keep clear of the panel by this. */}
      <style>{`:root { --beside: ${wide ? `${chosen}px` : "24rem"} }`}</style>
      {wide && <div aria-hidden className="shrink-0" style={{ width: chosen }} />}
      <AboveDialogs
        style={wide ? { width: chosen } : undefined}
        onKeyDown={(event) => {
          if (event.key === "Escape" && !wide) toggle();
        }}
        className={cn(
          "fixed flex flex-col overflow-visible",
          !phone && "inset-y-0 right-0 border-l",
          !wide && !phone && "w-96 shadow-2xl",
          phone && "inset-x-0 top-12 bottom-0 w-auto rounded-t-3xl border-t shadow-2xl",
        )}
      >
        {wide && <Edge width={chosen} />}
        <header className="flex h-12 shrink-0 items-center gap-1 pr-2 pl-4">
          <h2 className="flex-1 font-medium">Assistant</h2>
          {entries.length > 0 && (
            <Button variant="ghost" size="icon" aria-label="New conversation" onClick={() => void startAgain()}>
              <PlusIcon />
            </Button>
          )}
          <Button variant="ghost" size="icon" aria-label="Close the assistant" onClick={toggle}>
            <XIcon />
          </Button>
        </header>
        {entries.length === 0 ? <Welcome /> : <Entries entries={entries} busy={busy} />}
        <div className="grid gap-2 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          {question && <Ask key={question.id} {...question} />}
          {elsewhere && <Elsewhere />}
          {changes > 0 && !busy && <Changes count={changes} />}
          <Composer busy={busy} takesFocus={takesFocus} />
        </div>
      </AboveDialogs>
    </>
  );
}

function Welcome() {
  return (
    <div className="flex flex-1 flex-col justify-end gap-3 overflow-y-auto px-4">
      <p className="text-muted-foreground">
        Ask about this page, or say what you want done. It asks before it saves, sends or removes anything.
      </p>
      <ul className="grid justify-items-start gap-2">
        {SUGGESTIONS.map((suggestion) => (
          <li key={suggestion}>
            <Button variant="outline" size="sm" onClick={() => void send(suggestion)}>
              {suggestion}
            </Button>
          </li>
        ))}
      </ul>
    </div>
  );
}

const CLOSE_TO_END = 80;

function Entries({ entries, busy }: { entries: Entry[]; busy: boolean }) {
  const list = useRef<HTMLDivElement>(null);
  const follows = useRef(true);
  // Follows the answer as it is written, unless the person has scrolled up to read.
  useEffect(() => {
    if (follows.current) list.current?.scrollTo({ top: list.current.scrollHeight });
  }, [entries, busy]);
  const last = entries.at(-1);
  const silent = busy && last?.type !== "assistant" && !(last?.type === "step" && last.state === "running");
  return (
    <div
      ref={list}
      role="log"
      aria-label="Conversation"
      aria-busy={busy}
      // The scroll position is for the keyboard too.
      tabIndex={0}
      onScroll={({ currentTarget: { scrollHeight, scrollTop, clientHeight } }) => {
        follows.current = scrollHeight - scrollTop - clientHeight < CLOSE_TO_END;
      }}
      className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-contain px-4 py-2 outline-none focus-visible:ring-3 focus-visible:ring-ring/30 focus-visible:ring-inset"
    >
      {entries.map((entry) => (
        <Said key={entry.id} entry={entry} />
      ))}
      {silent && <p className="animate-pulse text-muted-foreground">Thinking…</p>}
    </div>
  );
}

function Said({ entry }: { entry: Entry }): ReactNode {
  if (entry.type === "step") {
    return (
      <p className="flex items-center gap-2 text-muted-foreground">
        <StepIcon state={entry.state} />
        {entry.title}
        {entry.state === "failed" && <span>(not done)</span>}
      </p>
    );
  }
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

function StepIcon({ state }: { state: "running" | "done" | "failed" }) {
  if (state === "running") return <LoaderCircleIcon className="size-4 shrink-0 animate-spin" />;
  if (state === "failed") return <XIcon className="size-4 shrink-0" />;
  return <CheckIcon className="size-4 shrink-0" />;
}

type AskProps = Omit<Question, "id">;

/** The assistant waits here for a yes. On a phone it is at the top, because forms come up from the bottom. */
function Ask({ text, detail, answer }: AskProps) {
  const heading = useRef<HTMLParagraphElement>(null);
  useEffect(() => heading.current?.focus(), []);
  return (
    <div role="group" aria-labelledby="assistant-question" className="grid gap-2 rounded-2xl border p-3">
      <p ref={heading} id="assistant-question" tabIndex={-1} className="font-medium outline-none">
        Allow this? <span className="font-normal">{text}</span>
      </p>
      {detail !== undefined && (
        <pre className="max-h-40 overflow-auto rounded-lg bg-muted p-2 text-xs whitespace-pre-wrap">{detail}</pre>
      )}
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
function Elsewhere() {
  return (
    <div className="flex items-center gap-2 rounded-2xl border py-1.5 pr-1.5 pl-3">
      <p className="flex-1">The next step needs an open page.</p>
      <Button size="sm" onClick={() => void continueHere()}>
        Continue here
      </Button>
    </div>
  );
}

function Changes({ count }: { count: number }) {
  return (
    <div className="flex items-center gap-2 rounded-2xl border py-1.5 pr-1.5 pl-3">
      <p className="flex-1">{count === 1 ? "1 value changed" : `${count} values changed`}</p>
      <Button variant="ghost" size="sm" onClick={() => void undoChanges()}>
        Undo
      </Button>
      <Button variant="secondary" size="sm" onClick={keepChanges}>
        Keep
      </Button>
    </div>
  );
}

function Composer({ busy, takesFocus }: { busy: boolean; takesFocus: boolean }) {
  const phone = usePhone();
  const [text, setText] = useState("");
  const field = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (takesFocus) field.current?.focus();
  }, [takesFocus]);
  const submit = () => {
    if (busy || text.trim() === "") return;
    setText("");
    void send(text);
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
        <Button type="button" size="icon" className="rounded-full" aria-label="Stop" onClick={() => void stop()}>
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

/** On a phone the page has the whole screen while it is being worked, and this says by whom. */
function Tucked({ entries }: { entries: Entry[] }) {
  const step = entries.findLast((entry) => entry.type === "step");
  return (
    <AboveDialogs className="fixed inset-x-3 bottom-[calc(4.25rem+env(safe-area-inset-bottom))] flex w-auto items-center gap-2 rounded-full border py-1.5 pr-1.5 pl-4 shadow-lg">
      <LoaderCircleIcon className="size-4 shrink-0 animate-spin" />
      <p role="status" className="min-w-0 flex-1 truncate">
        {step?.title ?? "Working"}
      </p>
      <Button size="sm" variant="secondary" onClick={() => void stop()}>
        Stop
      </Button>
    </AboveDialogs>
  );
}

/** The edge keeps hearing the pointer when it moves off it. */
function onPointerDown(event: PointerEvent<HTMLDivElement>): void {
  event.preventDefault();
  event.currentTarget.setPointerCapture(event.pointerId);
}

/** The panel's edge. Drag it, or move it with the arrow keys. */
function Edge({ width: current }: { width: number }) {
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "ArrowLeft") resize(current + STEP);
    else if (event.key === "ArrowRight") resize(current - STEP);
    else return;
    event.preventDefault();
  };
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize the assistant"
      aria-valuemin={NARROWEST}
      aria-valuemax={WIDEST}
      aria-valuenow={current}
      tabIndex={0}
      onKeyDown={onKeyDown}
      onPointerDown={onPointerDown}
      onPointerMove={(event) => {
        if (event.currentTarget.hasPointerCapture(event.pointerId)) resize(window.innerWidth - event.clientX);
      }}
      className="absolute inset-y-0 -left-1 z-10 w-2 cursor-col-resize touch-none outline-none after:absolute after:inset-y-0 after:left-1/2 after:w-px hover:after:bg-ring focus-visible:after:w-0.5 focus-visible:after:bg-ring active:after:bg-ring"
    />
  );
}
