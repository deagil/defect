import { useRef } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Ring, show, type Stop, StopCard, Tour } from "../point";

export const about = "How the assistant shows where something is, or walks someone through a page.";

const nothing = () => {};

/** The assistant does this when asked where something is or how a page works. Press a button to try it. */
export function TryIt() {
  const form = useRef<HTMLDivElement>(null);
  const start = (count: number) => {
    const [field, button] = [form.current?.querySelector("input"), form.current?.querySelector("button")];
    if (!field || !button) return;
    const stops: Stop[] = [
      { element: field, title: "Who to invite", text: "Their address goes here. They get an email with a link." },
      { element: button, title: "Send it", text: "Nothing is sent until you press this." },
    ];
    void show(stops.slice(0, count));
  };
  return (
    <div className="grid w-full max-w-sm gap-6">
      <div ref={form} className="flex gap-2 rounded-2xl border p-4">
        <Input aria-label="Email" placeholder="grace@example.com" />
        <Button>Invite</Button>
      </div>
      {/* On the app's own pages, the panel has this. */}
      <Tour />
      <div className="flex justify-center gap-2">
        <Button variant="outline" onClick={() => start(1)}>
          Highlight
        </Button>
        <Button variant="outline" onClick={() => start(2)}>
          Start the tour
        </Button>
      </div>
    </div>
  );
}

export function Highlight() {
  return (
    <div className="relative p-1.5">
      <Ring className="absolute inset-0" />
      <Button>Invite</Button>
    </div>
  );
}

const card = {
  title: "Who to invite",
  text: "Their address goes here.",
  takesFocus: false,
  onMove: nothing,
  onClose: nothing,
};

export function Note() {
  return (
    <div className="w-72">
      <StopCard {...card} at={0} count={1} />
    </div>
  );
}

export function StopOnATour() {
  return (
    <div className="w-72">
      <StopCard {...card} at={1} count={3} />
    </div>
  );
}
