import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Ring, startTour, StopCard, Tour } from "../point";

export const about = "How the assistant shows where something is, or walks someone through a page.";

const nothing = () => {};

const stops = [
  { spot: "example-email", title: "Who to invite", text: "Their address goes here. They get an email with a link." },
  { spot: "example-invite", title: "Send it", text: "Nothing is sent until you press this." },
];

/** The assistant does this when asked where something is or how a page works. A tour of your own is the same. */
export function TryIt() {
  return (
    <div className="grid w-full max-w-sm gap-6">
      <div className="flex gap-2 rounded-2xl border p-4">
        <Input data-spot="example-email" aria-label="Email" placeholder="grace@example.com" />
        <Button data-spot="example-invite">Invite</Button>
      </div>
      {/* On the app's own pages, the panel has this. */}
      <Tour />
      <div className="flex justify-center gap-2">
        <Button variant="outline" onClick={() => void startTour(stops.slice(0, 1))}>
          Highlight
        </Button>
        <Button variant="outline" onClick={() => void startTour(stops)}>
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
