import {
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
  TraceDescription,
  TraceLine,
  TraceTitle,
} from "@/components/ui/trace";
import { Fields, isEmpty } from "./fields";
import { StepIcon, StepIcons } from "./step-icon";

/**
 * What the assistant did, folded to one line while it works and after. To give it another look, change
 * step-icon.tsx, or this file. All it is given is the steps.
 */
export type Step = {
  id: string;
  type: "step";
  /** What it does while it runs, and what it did after: "Listing files", "Listed files". */
  title: string;
  /** What it is about, for the icon. See step-icon.tsx. */
  area: string;
  /** It is `refused` when the person said no. */
  state: "running" | "done" | "failed" | "refused";
  /** Whether it changes something, or only reads. */
  writes?: boolean;
  /** What the app's action was given, and what it gave back. Steps on the page have neither. */
  input?: unknown;
  output?: unknown;
};

const NAMED = 3;

const decapitalised = (title: string): string => title.charAt(0).toLowerCase() + title.slice(1);

/** "Listed files and opened a page", or how many there were if that would be long, and how many came to nothing. */
export function summaryOf(steps: Step[]): string {
  const done = steps.filter(({ state }) => state === "done");
  const undone = steps.length - done.length;
  if (done.length === 0) return `${undone} steps not done`;
  // The line is cut off where the panel ends, and what was not done must not be.
  return undone > 0 ? `${sumUp(done, 1)}, ${undone} not done` : sumUp(done, NAMED);
}

function sumUp(steps: Step[], named: number): string {
  const titles = [...new Set(steps.map(({ title }) => title))];
  if (titles.length > named) return `Took ${steps.length} steps`;
  return new Intl.ListFormat("en-GB").format(
    titles.map((title, index) => (index === 0 ? title : decapitalised(title))),
  );
}

const statuses = { running: "running", failed: "error", refused: undefined, done: undefined } as const;
const endings = { failed: "not done", refused: "not allowed" };

function Line({ step: { title, state } }: { step: Step }) {
  const status = statuses[state];
  return (
    <TraceLine {...(status ? { status } : {})} className="min-h-6">
      <TraceTitle>{title}</TraceTitle>
      {(state === "failed" || state === "refused") && (
        <TraceDescription className="text-muted-foreground">{endings[state]}</TraceDescription>
      )}
    </TraceLine>
  );
}

/** One step. It opens if there is more to know. */
function One({ step }: { step: Step }) {
  const { input, output, state, writes = false } = step;
  const result = state === "failed" ? "What went wrong" : writes ? "Response" : "Got back";
  if (isEmpty(input) && isEmpty(output)) return <Line step={step} />;
  return (
    <TraceCollapsible>
      <TraceCollapsibleTrigger>
        <Line step={step} />
      </TraceCollapsibleTrigger>
      <TraceCollapsibleContent className="my-1 ml-0 grid gap-2 border-0 pl-0">
        <Fields label={state === "refused" ? "Asked to send" : writes ? "Sent" : "Asked"} value={input} />
        <Fields label={result} value={output} />
      </TraceCollapsibleContent>
    </TraceCollapsible>
  );
}

/** Steps that came one after another, with nothing said between them. */
export function Steps({ steps, defaultOpen = false }: { steps: Step[]; defaultOpen?: boolean }) {
  const [only] = steps;
  if (!only) return null;
  if (steps.length === 1) {
    return (
      <div className="flex min-w-0 items-start gap-2">
        <StepIcon area={only.area} />
        <One step={only} />
      </div>
    );
  }
  const live = steps.findLast(({ state }) => state === "running");
  const areas = steps.map(({ area }) => area);
  // The one it is on comes last, where the eye is.
  const inOrder = live ? [...areas.filter((area) => area !== live.area), live.area] : areas;
  return (
    <TraceCollapsible defaultOpen={defaultOpen}>
      <TraceCollapsibleTrigger className="gap-2">
        <StepIcons areas={[...new Set(inOrder)]} />
        <TraceLine {...(live ? { status: "running" } : {})}>
          <TraceTitle>{live ? live.title : summaryOf(steps)}</TraceTitle>
        </TraceLine>
      </TraceCollapsibleTrigger>
      <TraceCollapsibleContent className="mt-2 ml-0 border-0 pl-0">
        <ol>
          {steps.map((step) => (
            <li
              key={step.id}
              className="relative flex gap-2 not-last:pb-3 not-last:before:absolute not-last:before:top-6.5 not-last:before:bottom-0.5 not-last:before:left-3 not-last:before:w-px not-last:before:bg-border"
            >
              <StepIcon area={step.area} />
              <One step={step} />
            </li>
          ))}
        </ol>
      </TraceCollapsibleContent>
    </TraceCollapsible>
  );
}
