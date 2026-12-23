import { Link, useRouter } from "@tanstack/react-router";
import { ChevronLeftIcon, SearchIcon, XIcon } from "lucide-react";
import { Fragment, type ReactNode, type RefObject, useEffect, useRef, useState } from "react";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb";
import { Button } from "@/components/ui/button";
import { Drawer, DrawerContent, DrawerHeader, DrawerTitle } from "@/components/ui/drawer";
import { cn } from "@/lib/utils";
import { navigation } from "./app";
import { runCommand } from "./commands";
import { usePhone, useWide } from "./media";
import { type Crumb, useTrail, useVisit } from "./trail";

type PageProps = {
  /** Only for a title that depends on data. Otherwise the route's `staticData.title` is used. */
  title?: string;
  description?: string;
  /** Buttons for the whole page. They stay in reach in the top bar when the page is scrolled. */
  actions?: ReactNode;
  /** Something beside the page, such as details of what is selected. Use `Inspector`. */
  inspector?: ReactNode;
  children: ReactNode;
};

/** One page of the app: its place in the breadcrumbs, its title, its buttons and its content. */
export function Page({ title, description, actions, inspector, children }: PageProps) {
  const trail = useTrail(title);
  const page = trail.at(-1) ?? { path: "/", title: "" };
  const before = useVisit(page);
  const heading = useRef<HTMLHeadingElement>(null);
  const scrolled = useScrolledPast(heading);
  return (
    <div className="flex min-w-0 flex-1">
      <div className="min-w-0 flex-1">
        <Bar trail={trail} before={before} scrolled={scrolled} />
        {/* No height of its own, so it starts beside the title and stops in the bar as the page scrolls. */}
        <div
          className={cn(
            "sticky top-2 z-20 flex h-0 justify-end gap-2 px-4 transition-[padding] sm:px-8",
            scrolled && "pr-14 sm:pr-4",
          )}
        >
          <div className="flex h-8 items-center gap-2">{actions}</div>
        </div>
        <main id="content" tabIndex={-1} className="mx-auto max-w-5xl px-4 pb-28 outline-none sm:px-8 sm:pb-12">
          <header className={cn("mb-6 grid gap-1", actions && "pr-32")}>
            <h1 ref={heading} className="font-heading text-2xl font-semibold tracking-tight">
              {page.title}
            </h1>
            {description && <p className="text-sm text-muted-foreground">{description}</p>}
          </header>
          {children}
        </main>
      </div>
      {inspector}
    </div>
  );
}

const BAR_HEIGHT = 48;

/** Whether the element has started to go under the top bar. */
function useScrolledPast(element: RefObject<HTMLElement | null>): boolean {
  const [past, setPast] = useState(false);
  useEffect(() => {
    if (!element.current) return undefined;
    const observer = new IntersectionObserver(
      ([entry]) =>
        setPast(entry !== undefined && entry.intersectionRatio < 1 && entry.boundingClientRect.top < BAR_HEIGHT),
      { rootMargin: `-${BAR_HEIGHT}px 0px 0px`, threshold: 1 },
    );
    observer.observe(element.current);
    return () => observer.disconnect();
  }, [element]);
  return past;
}

type BarProps = { trail: Crumb[]; before: Crumb | undefined; scrolled: boolean };

function Bar({ trail, before, scrolled }: BarProps) {
  const phone = usePhone();
  const above = trail.slice(0, -1);
  const page = trail.at(-1);
  return (
    <div
      className={cn(
        "sticky top-0 z-10 flex h-12 items-center gap-1 border-b border-transparent bg-background/85 px-2 backdrop-blur-lg transition-colors sm:px-8",
        scrolled && "border-border",
      )}
    >
      {phone ? (
        <Back page={page} before={before} above={above.at(-1)} />
      ) : (
        <Trail above={above} page={page} scrolled={scrolled} />
      )}
      {phone && (
        <>
          <p
            aria-hidden
            className={cn(
              "min-w-0 flex-1 truncate text-sm font-medium opacity-0 transition-opacity",
              scrolled && "opacity-100",
            )}
          >
            {page?.title}
          </p>
          <Button variant="ghost" size="icon-lg" aria-label="Search" onClick={() => void runCommand("ui.search")}>
            <SearchIcon />
          </Button>
        </>
      )}
    </div>
  );
}

function Trail({ above, page, scrolled }: { above: Crumb[]; page: Crumb | undefined; scrolled: boolean }) {
  if (above.length === 0) {
    return (
      <p aria-hidden className={cn("text-sm font-medium opacity-0 transition-opacity", scrolled && "opacity-100")}>
        {page?.title}
      </p>
    );
  }
  return (
    <Breadcrumb>
      <BreadcrumbList className="flex-nowrap">
        {above.map(({ path, title }) => (
          <Fragment key={path}>
            <BreadcrumbItem>
              <BreadcrumbLink render={<Link to={path} />}>{title}</BreadcrumbLink>
            </BreadcrumbItem>
            <BreadcrumbSeparator />
          </Fragment>
        ))}
        <BreadcrumbItem>
          <BreadcrumbPage>{page?.title}</BreadcrumbPage>
        </BreadcrumbItem>
      </BreadcrumbList>
    </Breadcrumb>
  );
}

const isPrimary = (path: string): boolean => navigation.some((place) => place.to === path);
const backClass = "-ml-1 flex h-10 max-w-[45%] items-center gap-0.5 rounded-md px-1 text-sm text-muted-foreground";

/** On a phone, one step back takes the place of the breadcrumbs. A page with a tab of its own has none. */
function Back({ page, before, above }: Record<"page" | "before" | "above", Crumb | undefined>) {
  const { history } = useRouter();
  if (page === undefined || isPrimary(page.path)) return <span className="w-2" />;
  if (before) {
    return (
      <button type="button" className={backClass} onClick={() => history.back()}>
        <ChevronLeftIcon className="size-5 shrink-0" />
        <span className="sr-only">Back to </span>
        <span className="truncate">{before.title}</span>
      </button>
    );
  }
  if (!above) return <span className="w-2" />;
  return (
    <Link to={above.path} className={backClass}>
      <ChevronLeftIcon className="size-5 shrink-0" />
      <span className="sr-only">Up to </span>
      <span className="truncate">{above.title}</span>
    </Link>
  );
}

type InspectorProps = { open: boolean; onClose: () => void; title: string; children: ReactNode };

/**
 * Details beside the page: a column of its own where there is room, a drawer from the side where there
 * is less, and one from the bottom on a phone. Keep what is selected in the address, so that the
 * details can be linked to and the back button closes them.
 */
export function Inspector({ open, onClose, title, children }: InspectorProps) {
  const wide = useWide();
  const phone = usePhone();
  if (!wide) {
    return (
      <Drawer
        open={open}
        onOpenChange={(next) => {
          if (!next) onClose();
        }}
        swipeDirection={phone ? "down" : "right"}
        showSwipeHandle={phone}
      >
        <DrawerContent>
          <DrawerHeader>
            <DrawerTitle>{title}</DrawerTitle>
          </DrawerHeader>
          <div className="overflow-y-auto p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">{children}</div>
        </DrawerContent>
      </Drawer>
    );
  }
  if (!open) return null;
  return (
    <aside aria-label={title} className="sticky top-0 flex h-dvh w-88 shrink-0 flex-col border-l bg-background">
      <div className="flex h-12 shrink-0 items-center justify-between gap-2 pr-2 pl-4">
        <h2 className="truncate text-sm font-medium">{title}</h2>
        <Button variant="ghost" size="icon" aria-label="Close" onClick={onClose}>
          <XIcon />
        </Button>
      </div>
      <div className="overflow-y-auto p-4">{children}</div>
    </aside>
  );
}
