import { type ReactNode, useId } from "react";
import { cn } from "@/lib/utils";

/**
 * What an action is given and gives back, for a person to read: names and values, and never JSON. The
 * person has to be able to tell what they allow without knowing how the app is made.
 */

const LISTED = 5;
const DEEPEST = 2;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export const isEmpty = (value: unknown): boolean =>
  value === undefined ||
  value === null ||
  value === "" ||
  (typeof value === "object" && Object.keys(value).length === 0);

/** "createdAt" as "Created", "projectId" as "Project", "isPrivate" as "Private", and "due_date" as "Due date". */
export function nameOf(key: string): string {
  const spaced = key.replaceAll(/([a-z\d])([A-Z])/g, "$1 $2").replaceAll(/[_-]+/g, " ");
  const words = spaced.toLowerCase().trim();
  const short = words.replace(/^(is|has) /, "").replace(/(?<=\w) (at|id|bytes)$/, "");
  return short === "id" ? "ID" : short.charAt(0).toUpperCase() + short.slice(1);
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const MOMENT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}.*(?:Z|[+-]\d{2}:?\d{2})$/;
const RANDOM_ID = /^(?:[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}|[\w-]{24,})$/i;

function readText(text: string): string {
  if (DAY.test(text) && !Number.isNaN(Date.parse(text))) {
    return new Date(text).toLocaleDateString("en-GB", { dateStyle: "medium", timeZone: "UTC" });
  }
  if (MOMENT.test(text) && !Number.isNaN(Date.parse(text))) {
    return new Date(text).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" });
  }
  return text;
}

const units = ["byte", "kilobyte", "megabyte", "gigabyte"];

function readSize(bytes: number): string {
  const step = Math.min(units.length - 1, Math.floor(Math.log10(Math.max(1, bytes)) / 3));
  const unit = units[step] ?? "byte";
  return (bytes / 1000 ** step).toLocaleString("en-GB", { style: "unit", unit, maximumFractionDigits: 1 });
}

const readNumber = (key: string, value: number): string =>
  /bytes$/i.test(key) ? readSize(value) : value.toLocaleString("en-GB");

/** Random ids say nothing to a person, so they are left out where something else tells what it is. */
function tellingOf(record: Record<string, unknown>): [string, unknown][] {
  const filled = Object.entries(record).filter(([, value]) => !isEmpty(value));
  const telling = filled.filter(([key, value]) => !(/id$/i.test(key) && RANDOM_ID.test(String(value))));
  return telling.length > 0 ? telling : filled;
}

type ValueProps = { value: unknown; name?: string; deep?: number; everything: boolean };

function Value({ value, name = "", deep = 0, everything }: ValueProps): ReactNode {
  if (isEmpty(value)) return "None";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "number") return readNumber(name, value);
  if (typeof value === "string")
    return everything ? readText(value) : <span className="line-clamp-4">{readText(value)}</span>;
  // What someone is asked to allow is shown to the end, however long and deep it is.
  if (!everything && deep > DEEPEST) return "and more";
  if (Array.isArray(value)) {
    const shown = everything ? value : value.slice(0, LISTED);
    return (
      <ul className="grid gap-1.5">
        {shown.map((each, index) => (
          <li key={index} className="not-last:border-b not-last:pb-1.5">
            <Value value={each} deep={deep + 1} everything={everything} />
          </li>
        ))}
        {value.length > shown.length && (
          <li className="text-muted-foreground">and {value.length - shown.length} more</li>
        )}
      </ul>
    );
  }
  if (!isRecord(value)) return null;
  return (
    <dl className={deep === 0 ? "divide-y" : "grid gap-0.5"}>
      {(everything ? Object.entries(value) : tellingOf(value)).map(([key, each]) => (
        <div key={key} className={cn("grid grid-cols-[minmax(0,2fr)_minmax(0,5fr)] gap-3", deep === 0 && "py-1.5")}>
          <dt className="text-muted-foreground">{nameOf(key)}</dt>
          <dd className="min-w-0 wrap-break-word">
            <Value value={each} name={key} deep={deep + 1} everything={everything} />
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** A box of names and values. `everything` is for what the person has to agree to: nothing is shortened or left out. */
export function Fields({ label, value, everything = false }: { label?: string; value: unknown; everything?: boolean }) {
  const id = useId();
  if (isEmpty(value)) return null;
  return (
    <div className="grid gap-1">
      {label !== undefined && (
        <p id={id} className="text-xs text-muted-foreground">
          {label}
        </p>
      )}
      <div
        role="group"
        {...(label === undefined ? {} : { "aria-labelledby": id })}
        className="max-h-56 overflow-auto rounded-xl bg-muted px-3 py-0.5 text-foreground [&>:not(dl)]:py-1.5"
      >
        <Value value={value} everything={everything} />
      </div>
    </div>
  );
}
