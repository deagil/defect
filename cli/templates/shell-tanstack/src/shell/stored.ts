import { useSyncExternalStore } from "react";

export type Stored<T extends string> = { get: () => T; set: (value: T) => void; use: () => T };

/** A choice kept in this browser. Every component that reads it changes with it, in other tabs too. */
export function stored<T extends string>(key: string, fallback: T, isValid: (value: string) => value is T): Stored<T> {
  const listeners = new Set<() => void>();
  const get = (): T => {
    const saved = localStorage.getItem(key);
    return saved !== null && isValid(saved) ? saved : fallback;
  };
  const subscribe = (listener: () => void) => {
    const fromOtherTab = (event: StorageEvent) => {
      if (event.key === key) listener();
    };
    listeners.add(listener);
    window.addEventListener("storage", fromOtherTab);
    return () => {
      listeners.delete(listener);
      window.removeEventListener("storage", fromOtherTab);
    };
  };
  return {
    get,
    set: (value) => {
      localStorage.setItem(key, value);
      for (const listener of listeners) listener();
    },
    use: () => useSyncExternalStore(subscribe, get, () => fallback),
  };
}
