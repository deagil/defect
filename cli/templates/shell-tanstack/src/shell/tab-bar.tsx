import { Link, useLocation } from "@tanstack/react-router";
import { EllipsisIcon, type LucideIcon } from "lucide-react";
import { useState } from "react";
import { Drawer, DrawerContent, DrawerHeader, DrawerTitle } from "@/components/ui/drawer";
import { navigation } from "./app";
import { isWithin } from "./sidebar";

const MOST_TABS = 5;
const fitsAll = navigation.length <= MOST_TABS;
const tabs = fitsAll ? navigation : navigation.slice(0, MOST_TABS - 1);
const rest = fitsAll ? [] : navigation.slice(MOST_TABS - 1);

const tabClass =
  "flex min-w-0 flex-1 flex-col items-center gap-0.5 rounded-lg py-1.5 text-[0.6875rem] text-muted-foreground outline-none focus-visible:ring-3 focus-visible:ring-ring/30 aria-[current=page]:font-medium aria-[current=page]:text-foreground";

function Face({ icon: Icon, label }: { icon: LucideIcon; label: string }) {
  return (
    <>
      <Icon className="size-5" />
      <span className="max-w-full truncate">{label}</span>
    </>
  );
}

/** The app's main places on a phone, within reach of a thumb. */
export function TabBar() {
  const path = useLocation({ select: (location) => location.pathname });
  const [open, setOpen] = useState(false);
  const current = (to: string) => (isWithin(path, to) ? "page" : undefined);
  return (
    <nav
      aria-label="Main"
      className="fixed inset-x-0 bottom-0 z-30 flex border-t bg-background/90 px-2 pb-[env(safe-area-inset-bottom)] backdrop-blur-lg sm:hidden"
    >
      {tabs.map(({ to, label, icon }) => (
        <Link key={to} to={to} aria-current={current(to)} className={tabClass}>
          <Face icon={icon} label={label} />
        </Link>
      ))}
      {rest.length > 0 && (
        <button
          type="button"
          aria-haspopup="dialog"
          aria-current={rest.some((place) => isWithin(path, place.to)) ? "page" : undefined}
          className={tabClass}
          onClick={() => setOpen(true)}
        >
          <Face icon={EllipsisIcon} label="More" />
        </button>
      )}
      <Drawer open={open} onOpenChange={setOpen} showSwipeHandle>
        <DrawerContent>
          <DrawerHeader>
            <DrawerTitle>More</DrawerTitle>
          </DrawerHeader>
          <ul className="grid gap-1 p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
            {rest.map(({ to, label, icon: Icon }) => (
              <li key={to}>
                <Link
                  to={to}
                  aria-current={current(to)}
                  onClick={() => setOpen(false)}
                  className="flex h-11 items-center gap-3 rounded-lg px-3 aria-[current=page]:bg-muted"
                >
                  <Icon className="size-5" />
                  {label}
                </Link>
              </li>
            ))}
          </ul>
        </DrawerContent>
      </Drawer>
    </nav>
  );
}
