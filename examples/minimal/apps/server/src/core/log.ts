/**
 * One JSON object per line: `{"time","level","message",...fields}`. Info goes to stdout, warnings
 * and errors to stderr. Never pass action input or output here: they may hold redacted fields.
 */
export type Level = "info" | "warn" | "error";

function serialize(value: unknown): unknown {
  if (value instanceof Error) {
    return {
      name: value.name,
      message: value.message,
      stack: value.stack,
      ...(value.cause === undefined ? {} : { cause: serialize(value.cause) }),
    };
  }
  return value;
}

// When whatever reads the output goes away, each write fails. That must not stop the server, and
// must not be reported as an uncaught error either: reporting writes a line, which would fail again.
for (const stream of [process.stdout, process.stderr]) stream.on("error", () => {});

export function log(level: Level, message: string, fields: Record<string, unknown> = {}): void {
  const entry: Record<string, unknown> = { time: new Date().toISOString(), level, message };
  for (const [key, value] of Object.entries(fields)) if (value !== undefined) entry[key] = serialize(value);
  const line = `${JSON.stringify(entry)}\n`;
  if (level === "info") process.stdout.write(line);
  else process.stderr.write(line);
}
