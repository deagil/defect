import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export const about = "The name of a control. Inside a Field, use FieldLabel.";

export function Default() {
  return (
    <div className="grid w-full max-w-xs gap-2">
      <Label htmlFor="label-email">Email</Label>
      <Input id="label-email" type="email" />
    </div>
  );
}

export function AroundAControl() {
  return (
    <Label>
      <Checkbox />
      Remember me
    </Label>
  );
}

export function ForADisabledControl() {
  return (
    <div className="flex items-center gap-2">
      <Checkbox id="label-disabled" disabled className="peer" />
      <Label htmlFor="label-disabled">Remember me</Label>
    </div>
  );
}
