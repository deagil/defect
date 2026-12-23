import { FieldLabel } from "@/components/ui/field";
import { Switch } from "@/components/ui/switch";

export const about = "Turns something on or off at once. In a form that has to be saved, use a checkbox.";

export function Default() {
  return (
    <FieldLabel>
      <Switch defaultChecked />
      Notifications
    </FieldLabel>
  );
}

export function States() {
  return (
    <div className="grid gap-3">
      <FieldLabel>
        <Switch />
        Off
      </FieldLabel>
      <FieldLabel>
        <Switch defaultChecked />
        On
      </FieldLabel>
      <FieldLabel>
        <Switch disabled />
        Disabled
      </FieldLabel>
      <FieldLabel>
        <Switch disabled defaultChecked />
        Disabled and on
      </FieldLabel>
      <FieldLabel>
        <Switch aria-invalid />
        Invalid
      </FieldLabel>
    </div>
  );
}

export function Small() {
  return (
    <FieldLabel>
      <Switch size="sm" defaultChecked />
      Compact lists
    </FieldLabel>
  );
}
