// Keeps code on Defect's primitives where lint rules cannot see the difference:
// - in integrations/, fetch and vendor SDKs only inside the `run` of a defineIntegration method,
//   which gives every call a deadline and an idempotency key;
// - HTTP routes only in surfaces/, which call the action runner.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const root = process.cwd();
const src = join(root, "apps/server/src");

function walk(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === "generated" ? [] : walk(path);
    return /\.tsx?$/.test(name) ? [path] : [];
  });
}

/**
 * Replaces comments and the contents of strings and templates with spaces, keeping every offset,
 * so brackets and names can be found without a parser. Template `${…}` parts stay visible.
 */
export function mask(text: string): string {
  // UTF-16 units, so offsets match the text's own indexes.
  const out = text.split("");
  const blank = (from: number, to: number) => {
    for (let i = from; i < to; i += 1) if (out[i] !== "\n") out[i] = " ";
  };
  const templates: number[] = [];
  let i = 0;
  while (i < text.length) {
    const char = text[i];
    const next = text[i + 1];
    if (templates.length > 0 && char === "}" && templates.at(-1) === 0) {
      templates.pop();
      i = skipTemplate(i + 1);
      continue;
    }
    if (char === "{" && templates.length > 0) templates[templates.length - 1] = (templates.at(-1) ?? 0) + 1;
    if (char === "}" && templates.length > 0) templates[templates.length - 1] = (templates.at(-1) ?? 0) - 1;
    if (char === "/" && next === "/") {
      const end = text.indexOf("\n", i);
      const stop = end === -1 ? text.length : end;
      blank(i, stop);
      i = stop;
    } else if (char === "/" && next === "*") {
      const end = text.indexOf("*/", i + 2);
      const stop = end === -1 ? text.length : end + 2;
      blank(i, stop);
      i = stop;
    } else if (char === '"' || char === "'") {
      let j = i + 1;
      while (j < text.length && text[j] !== char && text[j] !== "\n") j += text[j] === "\\" ? 2 : 1;
      blank(i + 1, j);
      i = j + 1;
    } else if (char === "`") {
      i = skipTemplate(i + 1);
    } else {
      i += 1;
    }
  }
  return out.join("");

  /** Blanks template text from `start` up to its end or its next `${`, and returns where to go on. */
  function skipTemplate(start: number): number {
    let j = start;
    while (j < text.length) {
      if (text[j] === "\\") {
        j += 2;
        continue;
      }
      if (text[j] === "`") {
        blank(start, j);
        return j + 1;
      }
      if (text[j] === "$" && text[j + 1] === "{") {
        blank(start, j);
        templates.push(0);
        return j + 2;
      }
      j += 1;
    }
    blank(start, j);
    return j;
  }
}

const OPEN = new Set(["(", "[", "{"]);
const CLOSE = new Set([")", "]", "}"]);

/** The offset just past the bracket that closes the one at `open`. */
function closing(masked: string, open: number): number {
  let depth = 0;
  for (let i = open; i < masked.length; i += 1) {
    if (OPEN.has(masked[i] ?? "")) depth += 1;
    else if (CLOSE.has(masked[i] ?? "")) {
      depth -= 1;
      if (depth === 0) return i + 1;
    }
  }
  return masked.length;
}

/** Where code may call vendors: the value of each `run` inside a `method(...)` call. */
function runBodies(masked: string): [number, number][] {
  const ranges: [number, number][] = [];
  for (const call of masked.matchAll(/\bmethod\s*\(/g)) {
    const open = call.index + call[0].length - 1;
    const end = closing(masked, open);
    const run = /\brun\s*:/.exec(masked.slice(open, end));
    if (!run) continue;
    // The value runs to the comma or bracket that ends the property at the object's own depth.
    let depth = 0;
    let stop = end - 1;
    for (let i = open + run.index + run[0].length; i < end; i += 1) {
      const char = masked[i] ?? "";
      if (OPEN.has(char)) depth += 1;
      else if (CLOSE.has(char)) {
        if (depth === 0) {
          stop = i;
          break;
        }
        depth -= 1;
      } else if (char === "," && depth === 0) {
        stop = i;
        break;
      }
    }
    ranges.push([open + run.index, stop]);
  }
  return ranges;
}

/**
 * Imports an integration may use anywhere: schema libraries, its own code, and TanStack AI, whose
 * adapters only describe a model. The assistant calls it, for as long as an answer takes.
 */
const ALLOWED_PACKAGE = /^(node:|\.|zod$|effect$|effect\/|@effect\/|@tanstack\/ai(-|$))/;

const lineOf = (text: string, offset: number) => text.slice(0, offset).split("\n").length;

export function integrationProblems(file: string, text: string): string[] {
  const masked = mask(text);
  const allowed = runBodies(masked);
  const inside = (offset: number) => allowed.some(([from, to]) => offset >= from && offset < to);
  const problems: string[] = [];
  const report = (offset: number, what: string) => {
    problems.push(
      `${file}:${lineOf(text, offset)}: ${what} outside a defineIntegration method. ` +
        "Call it inside `run` of `method({ deadline, key, run })`, so the call gets a deadline and an idempotency key.",
    );
  };

  for (const call of masked.matchAll(/(?<![\w.$])fetch\s*\(/g)) if (!inside(call.index)) report(call.index, "fetch");

  // Vendor SDKs: every value imported from a package other than the allowed ones.
  const importStatement = /^import\s+(?!type\b)([^;]*?)\s+from\s+["']([^"']+)["'];?/gm;
  const imports: { names: string[]; from: number; to: number }[] = [];
  for (const statement of text.matchAll(importStatement)) {
    const [whole, clause = "", source = ""] = statement;
    if (ALLOWED_PACKAGE.test(source)) continue;
    const names = clause
      .replaceAll(/[{}]/g, ",")
      .split(",")
      .map((part) => part.trim())
      .filter((part) => part && !part.startsWith("type "))
      .map(
        (part) =>
          part
            .split(/\s+as\s+|\*\s+as\s+/)
            .at(-1)
            ?.trim() ?? "",
      )
      .filter(Boolean);
    imports.push({ names, from: statement.index, to: statement.index + whole.length });
  }
  for (const { names, from, to } of imports) {
    for (const name of names) {
      for (const use of masked.matchAll(new RegExp(`(?<![\\w.$])${name.replaceAll("$", "\\$")}(?![\\w$])`, "g"))) {
        if (use.index >= from && use.index < to) continue;
        if (!inside(use.index)) report(use.index, `the vendor SDK ${name}`);
      }
    }
  }
  return problems;
}

function routeProblems(file: string, text: string): string[] {
  const path = relative(src, file);
  const inSurfaces = path.startsWith("surfaces/");
  const masked = mask(text);
  const problems: string[] = [];
  for (const use of masked.matchAll(/\bnew\s+Hono\s*\(/g)) {
    if (!inSurfaces && path !== "server.ts") {
      problems.push(
        `${relative(root, file)}:${lineOf(text, use.index)}: new Hono() outside surfaces/. ` +
          "Add a surface in apps/server/src/surfaces/ that calls runAction, and mount it in server.ts.",
      );
    }
  }
  for (const use of masked.matchAll(/\bHttpRouter\.(add|route|prefixAll)\s*\(/g)) {
    if (!inSurfaces) {
      problems.push(
        `${relative(root, file)}:${lineOf(text, use.index)}: an HTTP route outside surfaces/. ` +
          "Add a surface in apps/server/src/surfaces/ that calls runAction, and merge it in server.ts.",
      );
    }
  }
  return problems;
}

const invokedDirectly = process.argv[1]?.endsWith("check-primitives.ts");
if (invokedDirectly) {
  const problems: string[] = [];
  for (const file of walk(join(src, "integrations"))) {
    problems.push(...integrationProblems(relative(root, file), readFileSync(file, "utf8")));
  }
  for (const file of walk(src)) problems.push(...routeProblems(file, readFileSync(file, "utf8")));
  if (problems.length > 0) {
    console.error(`check-primitives:\n  ${problems.join("\n  ")}`);
    process.exit(1);
  }
  console.log("check-primitives: ok");
}
