/**
 * This tab's own name. It stays the same when the page is reloaded, so that the assistant can go on
 * with what it was doing here. A tab that was duplicated gets another.
 */

const KEPT = "assistant-tab";

/** Held for as long as the tab is open, so that another tab with the same name notices. */
const hold = (name: string): Promise<boolean> =>
  new Promise((resolve) => {
    void navigator.locks.request(`${KEPT}-${name}`, { ifAvailable: true }, (lock) => {
      resolve(lock !== null);
      return lock ? new Promise(() => {}) : undefined;
    });
  });

async function findName(): Promise<string> {
  const kept = sessionStorage.getItem(KEPT);
  // Browsers have no locks on a page that is not secure, such as one opened by a local address.
  if (kept && (!("locks" in navigator) || (await hold(kept)))) return kept;
  const name = crypto.randomUUID();
  sessionStorage.setItem(KEPT, name);
  if ("locks" in navigator) await hold(name);
  return name;
}

let name: Promise<string> | undefined;
export const thisTab = (): Promise<string> => (name ??= findName());
