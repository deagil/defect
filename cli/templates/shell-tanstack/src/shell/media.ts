import { useSyncExternalStore } from "react";

function useMedia(query: string): boolean {
  return useSyncExternalStore(
    (listener) => {
      const media = window.matchMedia(query);
      media.addEventListener("change", listener);
      return () => media.removeEventListener("change", listener);
    },
    () => window.matchMedia(query).matches,
    () => false,
  );
}

/** Narrower than Tailwind's `sm`, where the tab bar takes over from the sidebar. */
export const usePhone = (): boolean => useMedia("(width < 40rem)");

/** Tailwind's `lg`, from where a page has room for a second column. */
export const useWide = (): boolean => useMedia("(width >= 64rem)");
