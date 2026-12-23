import { Input } from "@/components/ui/input";

export const about = "One line of text. In a form, use the shell's TextField, which adds the label and the hint.";

export function Default() {
  return <Input aria-label="Name" placeholder="Ada Lovelace" className="max-w-xs" />;
}

export function States() {
  return (
    <div className="grid w-full max-w-xs gap-3">
      <Input aria-label="Empty" placeholder="Empty" />
      <Input aria-label="Filled" defaultValue="Filled in" />
      <Input aria-label="Disabled" disabled defaultValue="Disabled" />
      <Input aria-label="Read only" readOnly defaultValue="Read only" />
      <Input aria-label="Invalid" aria-invalid defaultValue="Invalid" />
    </div>
  );
}

export function Types() {
  return (
    <div className="grid w-full max-w-xs gap-3">
      <Input aria-label="Password" type="password" defaultValue="a-long-password" />
      <Input aria-label="Number" type="number" defaultValue="12" />
      <Input aria-label="Date" type="date" defaultValue="2026-01-31" />
      <Input aria-label="File" type="file" />
    </div>
  );
}
