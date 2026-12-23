import { ChevronsUpDownIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";

export const about = "Something that can be folded away. For steps and logs, use Trace.";

export function Default() {
  return (
    <Collapsible className="grid w-full max-w-sm gap-2">
      <div className="flex items-center justify-between">
        <p className="text-sm font-medium">Three people can see this</p>
        <CollapsibleTrigger render={<Button variant="ghost" size="icon-sm" aria-label="Show who" />}>
          <ChevronsUpDownIcon />
        </CollapsibleTrigger>
      </div>
      <CollapsibleContent className="text-sm text-muted-foreground">Ada, Grace and Katherine</CollapsibleContent>
    </Collapsible>
  );
}
