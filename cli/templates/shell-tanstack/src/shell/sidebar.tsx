import { Link, useLocation } from "@tanstack/react-router";
import { SearchIcon } from "lucide-react";
import type { KeyboardEvent, PointerEvent, ReactNode } from "react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { AccountMenu } from "./account-menu";
import { appName, navigation, type PrimaryPlace } from "./app";
import { runCommand } from "./commands";
import { useWide } from "./media";
import { stored } from "./stored";

const NARROWEST = 180;
const WIDEST = 320;
const USUAL = 232;
const RAIL = 56;
/** Dragged further in than this, the sidebar becomes a rail of icons. */
const FOLDS_AT = 120;
const STEP = 16;

const between = (width: number): number => Math.min(WIDEST, Math.max(NARROWEST, width));
const isWidth = (value: string): value is `${number}` => /^\d+$/.test(value);
const width = stored<`${number}`>("sidebar-width", `${USUAL}`, isWidth);

export const sidebarStates = ["open", "folded"] as const;
export type SidebarState = (typeof sidebarStates)[number];
const isState = (value: string): value is SidebarState => sidebarStates.some((each) => each === value);
export const sidebar = stored<SidebarState>("sidebar", "open", isState);

/** Whether this place is the page that is open, or above it. */
export function isWithin(path: string, to: string): boolean {
  return to === "/" ? path === "/" : path === to || path.startsWith(`${to}/`);
}

export function Sidebar() {
  const folded = sidebar.use() === "folded";
  const wide = useWide();
  const chosen = between(Number(width.use()));
  const narrow = folded || !wide;
  return (
    <nav
      aria-label="Main"
      style={{ width: narrow ? RAIL : chosen }}
      className="sticky top-0 hidden h-dvh shrink-0 flex-col gap-1 border-r bg-sidebar p-2 text-sidebar-foreground sm:flex"
    >
      <p className={cn("truncate px-2 py-1.5 font-heading text-sm font-semibold", narrow && "text-center")}>
        {narrow ? appName.slice(0, 1).toUpperCase() : appName}
      </p>
      <Hint label="Search" shown={narrow}>
        <button type="button" className={rowClass(narrow)} onClick={() => void runCommand("ui.search")}>
          <SearchIcon className="size-4 shrink-0" />
          <span className={cn("flex-1 text-left", narrow && "sr-only")}>Search</span>
        </button>
      </Hint>
      <ul className="mt-2 grid gap-0.5">
        {navigation.map((place) => (
          <Item key={place.to} place={place} narrow={narrow} />
        ))}
      </ul>
      <div className="mt-auto">
        <AccountMenu narrow={narrow} />
      </div>
      {wide && <Edge folded={folded} width={chosen} />}
    </nav>
  );
}

const rowClass = (narrow: boolean): string =>
  cn(
    "flex h-8 w-full items-center gap-2 rounded-lg px-2 text-sm text-sidebar-foreground/80 outline-none hover:bg-sidebar-accent focus-visible:ring-3 focus-visible:ring-ring/30 aria-[current=page]:bg-sidebar-accent aria-[current=page]:font-medium aria-[current=page]:text-sidebar-accent-foreground",
    narrow && "justify-center",
  );

function Item({ place, narrow }: { place: PrimaryPlace; narrow: boolean }) {
  const path = useLocation({ select: (location) => location.pathname });
  const { to, label, icon: Icon, children = [] } = place;
  const isHere = isWithin(path, to);
  const childIsHere = children.some((child) => isWithin(path, child.to));
  return (
    <li>
      <Hint label={label} shown={narrow}>
        <Link
          to={to}
          activeOptions={{ exact: true }}
          activeProps={{}}
          aria-current={isHere && (narrow || !childIsHere) ? "page" : undefined}
          className={rowClass(narrow)}
        >
          <Icon className="size-4 shrink-0" />
          <span className={cn("truncate", narrow && "sr-only")}>{label}</span>
        </Link>
      </Hint>
      {isHere && !narrow && children.length > 0 && (
        <ul className="mt-0.5 ml-4 grid gap-0.5 border-l pl-2">
          {children.map((child) => (
            <li key={child.to}>
              <Link
                to={child.to}
                aria-current={isWithin(path, child.to) ? "page" : undefined}
                className={rowClass(false)}
              >
                <span className="truncate">{child.label}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

/** The name of an icon, while the sidebar shows icons only. */
function Hint({ label, shown, children }: { label: string; shown: boolean; children: React.ReactElement }): ReactNode {
  if (!shown) return children;
  return (
    <Tooltip>
      <TooltipTrigger render={children} />
      <TooltipContent side="right">{label}</TooltipContent>
    </Tooltip>
  );
}

function resize(next: number): void {
  sidebar.set(next < FOLDS_AT ? "folded" : "open");
  if (next >= FOLDS_AT) width.set(`${between(Math.round(next))}`);
}

const toggle = () => void runCommand("ui.sidebar");

/** The edge keeps hearing the pointer when it moves off it. */
function onPointerDown(event: PointerEvent<HTMLDivElement>): void {
  event.preventDefault();
  event.currentTarget.setPointerCapture(event.pointerId);
}

/** The sidebar's edge. Drag it, or move it with the arrow keys. Enter or a double click folds it. */
function Edge({ folded, width: current }: { folded: boolean; width: number }) {
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Enter") toggle();
    else if (event.key === "ArrowLeft") resize(current === NARROWEST ? 0 : current - STEP);
    else if (event.key === "ArrowRight") resize(folded ? current : current + STEP);
    else return;
    event.preventDefault();
  };
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize the sidebar"
      aria-valuemin={RAIL}
      aria-valuemax={WIDEST}
      aria-valuenow={folded ? RAIL : current}
      tabIndex={0}
      onKeyDown={onKeyDown}
      onDoubleClick={toggle}
      onPointerDown={onPointerDown}
      onPointerMove={(event) => {
        if (event.currentTarget.hasPointerCapture(event.pointerId)) resize(event.clientX);
      }}
      className="absolute inset-y-0 -right-1 w-2 cursor-col-resize touch-none outline-none after:absolute after:inset-y-0 after:left-1/2 after:w-px hover:after:bg-ring focus-visible:after:w-0.5 focus-visible:after:bg-ring active:after:bg-ring"
    />
  );
}
