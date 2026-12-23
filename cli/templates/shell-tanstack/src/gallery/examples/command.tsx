import { CalendarIcon, SettingsIcon, UserIcon } from "lucide-react";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
  CommandShortcut,
} from "@/components/ui/command";

export const about =
  "A list to search and choose from with the keyboard. The shell's search is one, in a CommandDialog.";

export function Default() {
  return (
    <Command className="max-w-sm border">
      <CommandInput placeholder="Search" />
      <CommandEmpty>Nothing has that name.</CommandEmpty>
      <CommandList>
        <CommandGroup heading="Go to">
          <CommandItem value="calendar">
            <CalendarIcon />
            Calendar
          </CommandItem>
          <CommandItem value="profile">
            <UserIcon />
            Profile
          </CommandItem>
        </CommandGroup>
        <CommandSeparator />
        <CommandGroup heading="Do">
          <CommandItem value="settings">
            <SettingsIcon />
            Open settings
            <CommandShortcut>⌘S</CommandShortcut>
          </CommandItem>
          <CommandItem value="billing" disabled>
            Billing, disabled
          </CommandItem>
        </CommandGroup>
      </CommandList>
    </Command>
  );
}
