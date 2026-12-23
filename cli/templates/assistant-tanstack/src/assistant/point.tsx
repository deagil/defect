import { bindPersistentLayer } from "@ui-sdk/core";
import { XIcon } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { Button } from "@/components/ui/button";
import { Avatar } from "./avatar";
import { named } from "./spots";

/**
 * How the assistant shows the person something on the page: a ring around it with a note. One is a highlight,
 * and several in a row are a tour, which the person steps through. The page can be used all the while.
 */
export type Stop = { element: Element; title: string; text: string };
type Showing = { stops: Stop[]; end: (finished: boolean) => void };

const listeners = new Set<() => void>();
let showing: Showing | undefined;

function set(next: Showing | undefined): void {
  showing = next;
  for (const listener of listeners) listener();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/** Shows the stops one after another. Says whether the person saw the last one, or closed it before. */
export function show(stops: Stop[], signal?: AbortSignal): Promise<boolean> {
  showing?.end(false);
  if (stops.length === 0 || signal?.aborted) return Promise.resolve(false);
  return new Promise((resolve) => {
    const end = (finished: boolean) => {
      signal?.removeEventListener("abort", stop);
      set(undefined);
      resolve(finished);
    };
    const stop = () => end(false);
    signal?.addEventListener("abort", stop);
    set({ stops, end });
  });
}

/**
 * A tour of your own, for the first visit to a page or a "Show me round" button. A stop goes by its
 * `data-spot`, and is left out while the page does not have it. Says whether the person saw the last one.
 */
export function startTour(stops: { spot: string; title: string; text: string }[]): Promise<boolean> {
  return show(
    stops.flatMap(({ spot, title, text }) => {
      const element = named(spot);
      return element ? [{ element, title, text }] : [];
    }),
  );
}

type Box = { top: number; left: number; width: number; height: number };
const ROOM = 6;
const GAP = 12;
const EDGE = 12;
const CARD = 288;

/** Where the element is now. It looks again on every frame, because pages scroll and grow. */
function useBox(element: Element): Box {
  const [box, setBox] = useState<Box>(() => element.getBoundingClientRect());
  useLayoutEffect(() => {
    let frame = 0;
    const look = () => {
      const { top, left, width, height } = element.getBoundingClientRect();
      setBox((was) =>
        was.top === top && was.left === left && was.width === width && was.height === height
          ? was
          : { top, left, width, height },
      );
      frame = requestAnimationFrame(look);
    };
    look();
    return () => cancelAnimationFrame(frame);
  }, [element]);
  return box;
}

/** What is being shown, over everything else. It is on every page, with the panel. */
export function Tour() {
  const now = useSyncExternalStore(
    subscribe,
    () => showing,
    () => undefined,
  );
  return now && <Stops key={now.stops[0]?.title} {...now} />;
}

function Stops({ stops, end }: Showing) {
  const [at, setAt] = useState(0);
  const stop = stops[at];
  if (!stop) return null;
  return (
    <Spotlight
      key={at}
      stop={stop}
      at={at}
      count={stops.length}
      onMove={(next) => (next < stops.length ? setAt(next) : end(true))}
      onClose={() => end(at === stops.length - 1)}
    />
  );
}

type SpotlightProps = { stop: Stop; at: number; count: number; onMove: (to: number) => void; onClose: () => void };

function Spotlight({ stop: { element, title, text }, ...card }: SpotlightProps) {
  const layer = useRef<HTMLDivElement>(null);
  const [tall, setTall] = useState(0);
  const box = useBox(element);
  useEffect(() => {
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    element.scrollIntoView({ block: "center", behavior: calm ? "auto" : "smooth" });
    const shown = layer.current;
    if (!shown) return undefined;
    // Above dialogs as well, where the thing shown may be.
    shown.showPopover();
    setTall(shown.querySelector("[role=dialog]")?.getBoundingClientRect().height ?? 0);
    return bindPersistentLayer(shown);
  }, [element]);
  const below = box.top + box.height + ROOM + GAP;
  const fits = below + tall + EDGE <= window.innerHeight;
  const top = fits ? below : Math.max(EDGE, box.top - ROOM - GAP - tall);
  const left = Math.max(EDGE, Math.min(box.left, window.innerWidth - CARD - EDGE));
  return (
    <div
      ref={layer}
      popover="manual"
      data-agent-hidden
      className="pointer-events-none fixed inset-0 m-0 size-full max-h-none max-w-none border-0 bg-transparent p-0 text-foreground"
    >
      <Ring
        className="fixed shadow-[0_0_0_200vmax_rgb(0_0_0/0.35)]"
        style={{
          top: box.top - ROOM,
          left: box.left - ROOM,
          width: box.width + ROOM * 2,
          height: box.height + ROOM * 2,
        }}
      />
      <div className="pointer-events-auto fixed" style={{ top, left, width: CARD, maxWidth: "calc(100vw - 1.5rem)" }}>
        <StopCard title={title} text={text} {...card} />
      </div>
    </div>
  );
}

/** The ring around what is shown. */
export function Ring({ className = "", style }: { className?: string; style?: React.CSSProperties }) {
  return <div aria-hidden className={`rounded-xl outline-2 outline-ring ${className}`} style={style} />;
}

/** The note beside it. On a tour it also says how far along it is. */
export function StopCard({
  title,
  text,
  at,
  count,
  takesFocus = true,
  onMove,
  onClose,
}: Omit<SpotlightProps, "stop"> & { title: string; text: string; takesFocus?: boolean }) {
  const id = useId();
  const card = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (takesFocus) card.current?.focus({ preventScroll: true });
  }, [takesFocus]);
  const last = at === count - 1;
  return (
    <div
      ref={card}
      role="dialog"
      aria-labelledby={id}
      tabIndex={-1}
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.stopPropagation();
        onClose();
      }}
      className="grid gap-2 rounded-2xl bg-popover p-3 text-sm text-popover-foreground shadow-lg ring-1 ring-foreground/10 outline-none"
    >
      <div className="flex items-center gap-2">
        <Avatar />
        <p id={id} className="min-w-0 flex-1 font-medium">
          {title}
        </p>
        <Button variant="ghost" size="icon-sm" aria-label="Close" onClick={onClose}>
          <XIcon />
        </Button>
      </div>
      <p className="text-muted-foreground">{text}</p>
      <div className="flex items-center justify-end gap-2">
        {count > 1 && (
          <p className="mr-auto text-xs text-muted-foreground tabular-nums">
            {at + 1} of {count}
          </p>
        )}
        {at > 0 && (
          <Button variant="outline" size="sm" onClick={() => onMove(at - 1)}>
            Back
          </Button>
        )}
        <Button size="sm" onClick={() => onMove(at + 1)}>
          {last ? "Got it" : "Next"}
        </Button>
      </div>
    </div>
  );
}
