import { Slider } from "@/components/ui/slider";

export const about = "A number, or a range, where about right is good enough.";

export function Default() {
  return <Slider defaultValue={[40]} aria-label="Volume" className="max-w-xs" />;
}

export function Range() {
  return <Slider defaultValue={[20, 70]} aria-label="Price" className="max-w-xs" />;
}

export function Steps() {
  return <Slider defaultValue={[50]} step={25} aria-label="In steps of 25" className="max-w-xs" />;
}

export function Disabled() {
  return <Slider defaultValue={[40]} disabled aria-label="Disabled" className="max-w-xs" />;
}

export function Vertical() {
  return (
    <div className="h-40">
      <Slider defaultValue={[40]} orientation="vertical" aria-label="Height" />
    </div>
  );
}
