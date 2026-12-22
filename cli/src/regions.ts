/**
 * A feature's part of a file it shares with others:
 *
 *   // dstack:feature mcp
 *   import { mcpRoutes } from "./surfaces/mcp.js";
 *   // dstack:end mcp
 *
 * An app without the feature has `// dstack:feature mcp (off)` there instead. TypeScript files mark
 * regions with //, and .env and YAML files with #.
 */
const PREFIXES = ["//", "#"];
const isLine = (line: string, text: string) => PREFIXES.some((prefix) => line.trim() === `${prefix} ${text}`);
const startLine = (name: string) => `dstack:feature ${name}`;
const endLine = (name: string) => `dstack:end ${name}`;
const offLine = (name: string) => `dstack:feature ${name} (off)`;

type Block = { start: number; end: number };

function blocks(lines: string[], name: string, file: string): Block[] {
  const found: Block[] = [];
  let open: number | undefined;
  for (const [index, line] of lines.entries()) {
    if (isLine(line, startLine(name))) {
      if (open !== undefined) throw new Error(`${file}: region ${name} opened twice`);
      open = index;
    } else if (isLine(line, endLine(name))) {
      if (open === undefined) throw new Error(`${file}: region ${name} closed before it opened`);
      found.push({ start: open, end: index });
      open = undefined;
    }
  }
  if (open !== undefined) throw new Error(`${file}: region ${name} is never closed`);
  return found;
}

/** Replaces each region with a one-line marker, keeping its indentation. */
export function switchOff(text: string, name: string, file: string): string {
  const lines = text.split("\n");
  for (const block of blocks(lines, name, file).toReversed()) {
    const opening = /^\s*(\/\/|#) /.exec(lines[block.start] ?? "")?.[0] ?? "// ";
    lines.splice(block.start, block.end - block.start + 1, `${opening}${offLine(name)}`);
  }
  return lines.join("\n");
}

/** Whether the file has a place for the feature: its region, or the marker left when it is off. */
export const hasPlace = (text: string, name: string): boolean =>
  text.split("\n").some((line) => isLine(line, startLine(name)) || isLine(line, offLine(name)));

/** Puts each region of `source` back in place of the markers in `text`, in order. */
export function switchOn(text: string, source: string, name: string, file: string): string {
  const lines = text.split("\n");
  const sourceLines = source.split("\n");
  const regions = blocks(sourceLines, name, file).map((block) => sourceLines.slice(block.start, block.end + 1));
  const markers = lines.flatMap((line, index) => (isLine(line, offLine(name)) ? [index] : []));
  if (markers.length !== regions.length) {
    throw new Error(
      `${file} has ${markers.length} "${offLine(name)}" markers where dstack has ${regions.length} regions. ` +
        "Put the markers back where the feature's code goes, then try again.",
    );
  }
  for (const [position, index] of [...markers.entries()].toReversed()) {
    lines.splice(index, 1, ...(regions[position] ?? []));
  }
  return lines.join("\n");
}

/** One region of a `#` file, `body` being whole lines. */
export const region = (name: string, body: string, indent = ""): string =>
  `${indent}# ${startLine(name)}\n${body}${indent}# ${endLine(name)}\n`;

/** The marker for a feature that is off, in a `#` file. */
export const marker = (name: string, indent = ""): string => `${indent}# ${offLine(name)}\n`;
