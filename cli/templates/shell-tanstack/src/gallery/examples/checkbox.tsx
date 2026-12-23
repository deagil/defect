import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldContent, FieldDescription, FieldLabel } from "@/components/ui/field";

export const about = "Turns something on that takes effect once the form is saved. For at once, use a switch.";

export function Default() {
  return (
    <FieldLabel>
      <Checkbox defaultChecked />
      Send me the weekly report
    </FieldLabel>
  );
}

export function States() {
  return (
    <div className="grid gap-3">
      <FieldLabel>
        <Checkbox />
        Off
      </FieldLabel>
      <FieldLabel>
        <Checkbox defaultChecked />
        On
      </FieldLabel>
      <FieldLabel>
        <Checkbox disabled />
        Disabled
      </FieldLabel>
      <FieldLabel>
        <Checkbox disabled defaultChecked />
        Disabled and on
      </FieldLabel>
      <FieldLabel>
        <Checkbox aria-invalid />
        Invalid
      </FieldLabel>
    </div>
  );
}

export function WithADescription() {
  return (
    <Field orientation="horizontal" className="max-w-sm">
      <Checkbox id="checkbox-terms" />
      <FieldContent>
        <FieldLabel htmlFor="checkbox-terms">Accept the terms</FieldLabel>
        <FieldDescription>You can read them before you agree.</FieldDescription>
      </FieldContent>
    </Field>
  );
}
