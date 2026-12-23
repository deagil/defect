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
 * The icon of a step, on a tile of its area's colour. The area is the first part of the action's name, such
 * as `files` for `files.list`. Steps in the browser are of the area `page`, or `command`. Add your own here.
 */
type Tile = { icon: LucideIcon; tint: string };

const tints = {
  amber: "bg-amber-500/15 text-amber-600 dark:text-amber-400",
  blue: "bg-blue-500/15 text-blue-600 dark:text-blue-400",
  emerald: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400",
  orange: "bg-orange-500/15 text-orange-600 dark:text-orange-400",
  pink: "bg-pink-500/15 text-pink-600 dark:text-pink-400",
  rose: "bg-rose-500/15 text-rose-600 dark:text-rose-400",
  teal: "bg-teal-500/15 text-teal-600 dark:text-teal-400",
  violet: "bg-violet-500/15 text-violet-600 dark:text-violet-400",
};

const tiles: Record<string, Tile> = {
  page: { icon: AppWindowIcon, tint: tints.blue },
  command: { icon: SquareTerminalIcon, tint: tints.orange },
  files: { icon: FileIcon, tint: tints.amber },
  roles: { icon: ShieldIcon, tint: tints.violet },
  org: { icon: UsersIcon, tint: tints.teal },
  errors: { icon: TriangleAlertIcon, tint: tints.rose },
};

const spare = [tints.emerald, tints.pink, tints.teal, tints.violet, tints.amber, tints.blue];

/** An area without a tile gets a colour from its name, so it has the same one every time. */
const tileOf = (area: string): Tile => {
  const known = Object.hasOwn(tiles, area) ? tiles[area] : undefined;
  if (known) return known;
  const sum = Array.from(area, (letter) => letter.charCodeAt(0)).reduce((total, code) => total + code, 0);
  return { icon: WrenchIcon, tint: spare[sum % spare.length] ?? tints.blue };
};

export function StepIcon({ area, className }: { area: string; className?: string }) {
  const { icon: Icon, tint } = tileOf(area);
  return (
    <span
      aria-hidden
      className={cn(
        "inline-flex size-6 shrink-0 items-center justify-center rounded-md backdrop-blur-sm",
        tint,
        className,
      )}
    >
      <Icon className="size-3.5" />
    </span>
  );
}

const MOST = 5;

/** Beside the one line that stands for several steps: the tiles like a hand of cards, straight under the pointer. */
export function StepIcons({ areas }: { areas: string[] }) {
  const shown = areas.slice(-MOST);
  return (
    <span aria-hidden className="flex shrink-0 -space-x-1">
      {shown.map((area, index) => (
        <StepIcon
          key={area}
          area={area}
          className={cn(
            "transition-transform duration-200 group-hover/trace-collapsible-trigger:rotate-0 motion-reduce:transition-none",
            shown.length > 1 && (index % 2 === 0 ? "rotate-6" : "-rotate-6"),
          )}
        />
      ))}
    </span>
  );
}
