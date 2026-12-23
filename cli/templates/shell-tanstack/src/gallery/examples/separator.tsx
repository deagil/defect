import { Separator } from "@/components/ui/separator";

export const about = "A line between things that are apart.";

export function Horizontal() {
  return (
    <div className="grid w-full max-w-xs gap-3 text-sm">
      <p>Yours</p>
      <Separator />
      <p>Shared with you</p>
    </div>
  );
}

export function Vertical() {
  return (
    <div className="flex h-5 items-center gap-3 text-sm">
      <span>Docs</span>
      <Separator orientation="vertical" />
      <span>Source</span>
    </div>
  );
}
