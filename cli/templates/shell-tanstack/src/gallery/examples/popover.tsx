import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover";
import { TextField } from "@/shell/form";

export const about = "A little more, beside the button that opens it. For a list of things to do, use a dropdown menu.";

export function Default() {
  return (
    <Popover>
      <PopoverTrigger render={<Button variant="outline" />}>Size</PopoverTrigger>
      <PopoverContent>
        <PopoverHeader>
          <PopoverTitle>Size</PopoverTitle>
          <PopoverDescription>In pixels.</PopoverDescription>
        </PopoverHeader>
        <TextField name="width" label="Width" type="number" defaultValue="320" />
      </PopoverContent>
    </Popover>
  );
}

export function Sides() {
  return (
    <div className="flex flex-wrap justify-center gap-2">
      {(["top", "right", "bottom", "left"] as const).map((side) => (
        <Popover key={side}>
          <PopoverTrigger render={<Button variant="outline" className="capitalize" />}>{side}</PopoverTrigger>
          <PopoverContent side={side} className="w-40">
            On the {side}
          </PopoverContent>
        </Popover>
      ))}
    </div>
  );
}
