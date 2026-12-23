import {
  AppWindowIcon,
  FileIcon,
  type LucideIcon,
  ShieldIcon,
  SquareTerminalIcon,
  TriangleAlertIcon,
  UsersIcon,
  WrenchIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * The icon of a step. Its area is the first part of the action's name, such as `files` for `files.list`.
 * Steps in the browser are of the area `page`, or `command`. Add your own areas here.
 */
const icons: Record<string, LucideIcon> = {
  page: AppWindowIcon,
  command: SquareTerminalIcon,
  files: FileIcon,
  roles: ShieldIcon,
  org: UsersIcon,
  errors: TriangleAlertIcon,
};

export function StepIcon({ area, className }: { area: string; className?: string }) {
  const Icon = icons[area] ?? WrenchIcon;
  return (
    <span
      aria-hidden
      className={cn("inline-flex size-6 shrink-0 items-center justify-center text-muted-foreground", className)}
    >
      <Icon className="size-4" />
    </span>
  );
}

/** Beside the one line that stands for several steps. The areas are in the order they came, each once. */
export function StepIcons({ areas }: { areas: string[] }) {
  return <StepIcon area={areas.at(-1) ?? "page"} />;
}
