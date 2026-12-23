import { useState } from "react";
import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { places } from "./app";
import { runCommand, useCommandList } from "./commands";

const GO = "go:";
/** Search already lists every place, and is itself open. */
const LEFT_OUT = ["ui.navigate", "ui.search"];

/** Search over the app's pages, and the commands that can run without being told more. */
export function Search({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const commands = useCommandList().filter(
    ({ name, fields }) => !LEFT_OUT.includes(name) && Object.values(fields).every((field) => field.optional),
  );
  // Opened again while it is still closing, it would keep what was typed the last time.
  const [wasOpen, setWasOpen] = useState(open);
  const [times, setTimes] = useState(0);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setTimes(times + 1);
  }
  const choose = (value: string) => {
    onOpenChange(false);
    if (value.startsWith(GO)) void runCommand("ui.navigate", { to: value.slice(GO.length) });
    else void runCommand(value);
  };
  return (
    <CommandDialog open={open} onOpenChange={onOpenChange} title="Search" description="Find a page or a command">
      <Command key={times} onAction={choose}>
        <CommandInput placeholder="Search pages and commands" />
        <CommandEmpty>Nothing has that name.</CommandEmpty>
        <CommandList>
          <CommandGroup heading="Go to">
            {places.map(({ to, label }) => (
              <CommandItem key={to} value={`${GO}${to}`}>
                {label}
              </CommandItem>
            ))}
          </CommandGroup>
          <CommandGroup heading="Do">
            {commands.map(({ name, title }) => (
              <CommandItem key={name} value={name}>
                {title}
              </CommandItem>
            ))}
          </CommandGroup>
        </CommandList>
      </Command>
    </CommandDialog>
  );
}
