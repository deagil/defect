import type { AnyRouter } from "@tanstack/react-router";
import { sidebar, sidebarStates } from "@/shell/sidebar";
import { theme } from "@/shell/theme";
import { runCommand } from "@/shell/commands";
import { isTalk, onTalk, restore, talk } from "./stand/conversation";

/**
 * What the person has in front of them, so that the same can be shown in another style: which page, how far
 * down, and how far the conversation is. The page around this one passes it on. See ../README.md.
 */
type View = {
  path: string;
  dark: boolean;
  sidebar: string;
  assistant: string;
  /** Nothing at the top of the page. */
  spot: Spot | null;
  /** How far down the conversation is scrolled, from 0 to 1. */
  read: number;
  talk: unknown;
};

/**
 * A place on the page that is the same in every style, although the parts have other heights there: a part by
 * its number, and how much of it is above the line, or how many pixels it starts below it.
 */
type Spot = { part: number; above: number; below: number };

const LINE = 80;
const PARTS = "main :is([data-slot=card], [data-slot=alert], h1, h2, h3, tr, li, form, section)";

const partsOf = () => [...document.querySelectorAll(PARTS)];
const log = () => document.querySelector("[role=log]");

function findSpot(): Spot | null {
  if (window.scrollY <= 0) return null;
  let best: (Spot & { rank: number }) | null = null;
  for (const [part, element] of partsOf().entries()) {
    const { top, height } = element.getBoundingClientRect();
    if (height === 0 || top + height < LINE) continue;
    // The smallest part on the line says most. Without one, the next part below it.
    const isOnLine = top <= LINE;
    const rank = isOnLine ? height : 1e6 + top;
    if (best && best.rank <= rank) continue;
    best = { part, rank, above: isOnLine ? (LINE - top) / height : 0, below: isOnLine ? 0 : top - LINE };
  }
  return best && { part: best.part, above: best.above, below: best.below };
}

function goTo(spot: Spot | null): void {
  const element = spot === null ? undefined : partsOf()[spot.part];
  if (!spot || !element) {
    window.scrollTo({ top: 0, behavior: "instant" });
    return;
  }
  const { top, height } = element.getBoundingClientRect();
  window.scrollBy({ top: top + height * spot.above - LINE - spot.below, behavior: "instant" });
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;
const isSpot = (value: unknown): value is Spot =>
  isRecord(value) && [value.part, value.above, value.below].every((each) => typeof each === "number");

/** Tells the page around this one about every change, and takes over what it says. */
export function shareView(router: AnyRouter): void {
  let told = "";
  /** While it takes over a view, what changes is not news. */
  let taking = false;

  const look = (): View => {
    const list = log();
    const room = list ? list.scrollHeight - list.clientHeight : 0;
    return {
      path: router.state.location.pathname,
      dark: document.documentElement.classList.contains("dark"),
      sidebar: sidebar.get(),
      assistant: document.querySelector("aside[aria-label=Assistant]") ? "open" : "closed",
      spot: findSpot(),
      read: list && room > 0 ? list.scrollTop / room : 1,
      talk: talk(),
    };
  };
  const tell = () => {
    if (taking) return;
    const view = look();
    const text = JSON.stringify(view);
    if (text === told) return;
    told = text;
    window.parent.postMessage({ type: "view", view }, "*");
  };

  const take = async (view: Record<string, unknown>) => {
    taking = true;
    const now = look();
    if (typeof view.dark === "boolean" && view.dark !== now.dark) theme.set(view.dark ? "dark" : "light");
    const state = sidebarStates.find((each) => each === view.sidebar);
    if (state) sidebar.set(state);
    if (typeof view.path === "string" && view.path !== now.path) await router.navigate({ to: view.path });
    if (typeof view.assistant === "string" && view.assistant !== now.assistant) {
      await runCommand("ui.assistant", { state: view.assistant });
    }
    if (isTalk(view.talk)) restore(view.talk);
    // The page has to be drawn before it can be scrolled. Not a frame: a hidden page may get none.
    await new Promise((resolve) => setTimeout(resolve));
    goTo(isSpot(view.spot) ? view.spot : null);
    const list = log();
    if (list && typeof view.read === "number") list.scrollTop = view.read * (list.scrollHeight - list.clientHeight);
    // Scrolling is told a little later.
    setTimeout(() => {
      taking = false;
    }, 50);
  };

  // The conversation scrolls inside the page, and only the capture phase hears that.
  window.addEventListener("scroll", tell, { capture: true, passive: true });
  router.subscribe("onRendered", tell);
  onTalk(tell);
  new MutationObserver(tell).observe(document.documentElement, { attributeFilter: ["class"] });
  // The assistant and the sidebar open and close by a click or a key.
  for (const event of ["click", "keyup"]) window.addEventListener(event, () => setTimeout(tell, 100));
  window.addEventListener("message", ({ source, data }: MessageEvent<unknown>) => {
    if (source !== window.parent || !isRecord(data)) return;
    if (data.type === "view" && isRecord(data.view)) void take(data.view);
    if (data.type === "look" && typeof data.dark === "boolean") theme.set(data.dark ? "dark" : "light");
  });
}
