import { BoldIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

export const about = "What a button without words does. Phones do not show it, so it never holds what someone needs.";

export function Default() {
  return (
    <Tooltip>
      <TooltipTrigger render={<Button variant="outline" size="icon" aria-label="Bold" />}>
        <BoldIcon />
      </TooltipTrigger>
      <TooltipContent>
        Bold <Kbd>⌘B</Kbd>
      </TooltipContent>
    </Tooltip>
  );
}

export function Sides() {
  return (
    <div className="flex flex-wrap justify-center gap-2">
      {(["top", "right", "bottom", "left"] as const).map((side) => (
        <Tooltip key={side}>
          <TooltipTrigger render={<Button variant="outline" className="capitalize" />}>{side}</TooltipTrigger>
          <TooltipContent side={side}>On the {side}</TooltipContent>
        </Tooltip>
      ))}
    </div>
  );
}
