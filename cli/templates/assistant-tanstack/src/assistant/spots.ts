import { elementOf } from "@ui-sdk/react/observe";

/**
 * What the assistant can point at besides ui-sdk's parts, which have refs already: links, cards, tables,
 * headings, and anything with a `data-spot`. It can show these to the person and nothing else.
 */
export type Spot = { ref: string; component: string; label: string; spot?: string };

const MOST = 80;
const LONGEST = 80;
const kinds: [string, string][] = [
  ["a[href]", "link"],
  ["[data-slot=card]", "card"],
  ["table", "table"],
  ["h1, h2, h3", "heading"],
];
const all = ["[data-spot]", ...kinds.map(([selector]) => selector)].join(", ");

const refs = new WeakMap<Element, string>();
const elements = new Map<string, WeakRef<Element>>();

function refOf(element: Element): string {
  const known = refs.get(element);
  if (known !== undefined) return known;
  const ref = `s${elements.size + 1}`;
  refs.set(element, ref);
  elements.set(ref, new WeakRef(element));
  return ref;
}

const textOf = (element: Element | null | undefined): string | undefined =>
  element?.textContent?.replaceAll(/\s+/g, " ").trim().slice(0, LONGEST) || undefined;

/** What a person would call it. */
function labelOf(element: Element, component: string): string | undefined {
  const named = element.getAttribute("aria-label") ?? undefined;
  if (named !== undefined) return named;
  if (component === "card") return textOf(element.querySelector("[data-slot=card-title], h1, h2, h3"));
  if (component === "table") return textOf(element.querySelector("caption")) ?? textOf(element.querySelector("thead"));
  return textOf(element);
}

const visible = (element: Element): boolean =>
  element.closest("[data-agent-hidden]") === null && element.checkVisibility({ visibilityProperty: true });

export function listSpots(): Spot[] {
  return [...document.querySelectorAll(all)]
    .filter(visible)
    .flatMap((element): Spot[] => {
      const component = kinds.find(([selector]) => element.matches(selector))?.[1] ?? "part";
      const spot = element.getAttribute("data-spot") ?? undefined;
      const label = labelOf(element, component) ?? spot;
      if (label === undefined) return [];
      return [{ ref: refOf(element), component, label, ...(spot === undefined ? {} : { spot }) }];
    })
    .slice(0, MOST);
}

/** The part of the page with this `data-spot`. The same page can have it twice, for a phone and a computer. */
export const named = (spot: string): Element | undefined =>
  [...document.querySelectorAll(`[data-spot="${CSS.escape(spot)}"]`)].find(visible);

/** Whatever a ref stands for, if it is still on the page. A spot's name does as well. */
export function toShow(ref: string): Element | undefined {
  const element = elementOf(ref) ?? elements.get(ref)?.deref() ?? named(ref);
  return element?.isConnected ? element : undefined;
}
