import { getTableColumns } from "drizzle-orm";
import type { Who } from "./links.js";
import { covers, type Rules } from "./rules.js";
import { recordTableName } from "./tracked-db.js";

// generated/access.md: the access rules as tables, for people to check. A change to a rule, or a new
// column, shows up there in the pull request.

function describeMatch(where: object): string {
  return Object.entries(where)
    .map(([key, value]: [string, unknown]) => {
      if (value === null) return `${key} is empty`;
      if (typeof value !== "object" || value instanceof Date) return `${key} is ${JSON.stringify(value)}`;
      if ("in" in value && Array.isArray(value.in))
        return `${key} is ${value.in.map((each) => JSON.stringify(each)).join(" or ")}`;
      if ("not" in value) return `${key} is not ${value.not === null ? "empty" : JSON.stringify(value.not)}`;
      return `${key} is anything`;
    })
    .join(", ");
}

function describeWho(who: Who): string {
  if (who.kind === "permission") return `has the ${who.name} permission`;
  if (who.kind === "linkHolder") return "has its secret link";
  if (who.kind === "anyone") return "is anyone, signed in or not";
  if (who.kind === "signedIn") return "is signed in";
  if (who.kind === "member") return `is in ${recordTableName(who.table)}`;
  if (who.steps.length === 0) return `is its ${who.at.join(", ")}`;
  const steps = who.steps.map(({ table, where, also }) => {
    const beside = also.map((side) =>
      [recordTableName(side.table), describeMatch(side.where)].filter(Boolean).join(": "),
    );
    const details = [describeMatch(where), ...beside.map((each) => `with ${each}`)].filter(Boolean).join("; ");
    return details ? `${recordTableName(table)} (${details})` : recordTableName(table);
  });
  return `is linked through ${steps.join(", then ")}`;
}

const row = (first: string, cells: string[]) => `| ${[first, ...cells].join(" | ")} |`;

function describeRules(rules: Rules): string[] {
  const { each } = rules;
  const records = each.map(({ when, has }) => {
    const conditions = [describeMatch(when), has > 0 ? `${has} more in the rule` : ""].filter(Boolean);
    return conditions.join("; ") || "every one";
  });
  const field = (key: string) =>
    each.map(({ view, edit }) => {
      const does = [covers(view, key) ? "see" : "", covers(edit, key) ? "change" : ""].filter(Boolean);
      return does.join(", ") || "-";
    });
  return [
    `## ${rules.name}`,
    "",
    row(
      "",
      each.map(({ name }) => name),
    ),
    row(
      "---",
      each.map(() => "---"),
    ),
    row(
      "Whoever",
      each.map(({ who }) => who.map(describeWho).join(", or ")),
    ),
    row("Which records", records),
    row(
      "Can also",
      each.map(({ can }) => can.join(", ") || "-"),
    ),
    ...Object.keys(getTableColumns(rules.table)).map((key) => row(`\`${key}\``, field(key))),
    "",
  ];
}

export function accessReference(list: readonly Rules[]): string {
  return [
    "# Who can see and change what",
    "",
    "Generated from `access/`. Do not edit by hand. Someone matched by several rules gets all of what they give.",
    "",
    ...(list.length === 0 ? ["No table has access rules.", ""] : list.flatMap(describeRules)),
  ].join("\n");
}
