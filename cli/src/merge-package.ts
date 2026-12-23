type Json = Record<string, unknown>;

const isObject = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
const isSorted = (keys: string[]): boolean => same(keys, keys.toSorted());

/** Sets a key, putting a new one after the key it follows in `like`, or in order if the keys are sorted. */
function place(target: Json, key: string, value: unknown, like: Json): Json {
  if (key in target) return { ...target, [key]: value };
  const entries = Object.entries(target);
  const keys = Object.keys(like);
  const previous = keys.slice(0, keys.indexOf(key)).findLast((each) => each in target);
  const at = previous === undefined ? 0 : entries.findIndex(([each]) => each === previous) + 1;
  const placed = [...entries.slice(0, at), [key, value], ...entries.slice(at)] as [string, unknown][];
  const sorted = entries.length > 1 && isSorted(entries.map(([each]) => each));
  return Object.fromEntries(sorted ? placed.toSorted(([a], [b]) => (a < b ? -1 : 1)) : placed);
}

function without(target: Json, key: string): Json {
  return Object.fromEntries(Object.entries(target).filter(([each]) => each !== key));
}

/** `base` and `theirs` as they would be had they started from `ours`: they differ from it only where Defect changed. */
function mergeObjects(base: Json, ours: Json, theirs: Json): { base: Json; theirs: Json } {
  let before = ours;
  let after = ours;
  for (const key of new Set([...Object.keys(theirs), ...Object.keys(base)])) {
    const [was, mine, now] = [base[key], ours[key], theirs[key]];
    if (same(was, now) || same(mine, now)) continue;
    if (isObject(mine) && isObject(now) && (was === undefined || isObject(was))) {
      const inner = mergeObjects(was ?? {}, mine, now);
      before = { ...before, [key]: inner.base };
      after = { ...after, [key]: inner.theirs };
      continue;
    }
    after = now === undefined ? without(after, key) : place(after, key, now, theirs);
    // Both changed it. With the value they started from in place, git sees that and shows both.
    if (!same(was, mine)) before = was === undefined ? without(before, key) : place(before, key, was, base);
  }
  return { base: before, theirs: after };
}

const text = (value: Json): string => `${JSON.stringify(value, null, 2)}\n`;

/**
 * Prepares a package.json for git, which merges by line and so would call it a conflict when an app adds a
 * package next to one that Defect upgrades. What is left for git to merge is only what Defect changed, and
 * it conflicts only where the app changed the same entry.
 */
export function rebasePackage(base: string, ours: string, theirs: string): { base: string; theirs: string } {
  const [was, mine, now]: unknown[] = [JSON.parse(base), JSON.parse(ours), JSON.parse(theirs)];
  if (!isObject(was) || !isObject(mine) || !isObject(now)) return { base, theirs };
  const merged = mergeObjects(was, mine, now);
  // The app's own text where nothing clashes, so that its formatting is no conflict either.
  const unchanged = same(merged.base, mine);
  return {
    base: unchanged ? ours : text(merged.base),
    theirs: same(merged.theirs, mine) ? ours : text(merged.theirs),
  };
}
