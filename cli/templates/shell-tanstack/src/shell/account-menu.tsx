import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { ChevronsUpDownIcon } from "lucide-react";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { authClient } from "@/lib/auth";
import { answerOf, sessionKey, useSession } from "@/shell/session";
import { runCommand } from "./commands";

export const initialsOf = (name: string): string =>
  name
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => word.slice(0, 1).toUpperCase())
    .join("");

/** Ends the session, and forgets everything that was loaded for the person. */
export function useSignOut(): () => Promise<void> {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  return async () => {
    await answerOf(authClient.signOut());
    queryClient.setQueryData(sessionKey, null);
    queryClient.removeQueries({ predicate: ({ queryKey }) => queryKey[0] !== sessionKey[0] });
    await navigate({ to: "/sign-in" });
  };
}

/** The person signed in, at the foot of the sidebar. */
export function AccountMenu({ narrow }: { narrow: boolean }) {
  const person = useSession().data?.user;
  if (!person) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={`Account of ${person.name}`}
        className="flex w-full items-center gap-2 rounded-lg p-1.5 text-left text-sm outline-none hover:bg-sidebar-accent focus-visible:ring-3 focus-visible:ring-ring/30 aria-expanded:bg-sidebar-accent"
      >
        <Avatar className="size-7">
          <AvatarFallback>{initialsOf(person.name)}</AvatarFallback>
        </Avatar>
        {!narrow && (
          <>
            <span className="min-w-0 flex-1 truncate">{person.name}</span>
            <ChevronsUpDownIcon className="size-4 text-muted-foreground" />
          </>
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="start" className="min-w-56">
        <DropdownMenuGroup>
          <DropdownMenuLabel className="truncate">{person.email}</DropdownMenuLabel>
          <DropdownMenuItem onClick={() => void runCommand("ui.navigate", { to: "/settings/account" })}>
            Account
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => void runCommand("ui.navigate", { to: "/settings" })}>
            Settings
          </DropdownMenuItem>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => void runCommand("account.signOut")}>Sign out</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
