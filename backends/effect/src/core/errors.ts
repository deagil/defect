import { createHash, randomUUID } from "node:crypto";
import type pg from "pg";
import { log } from "./log.js";
import { REDACTED } from "./sensitive.js";

/** Where an error happened. */
export type ErrorSource = "action" | "workflow_step" | "integration" | "webhook" | "schedule" | "process";

export type ErrorReport = {
  source: ErrorSource;
  /** Which one: the action, the workflow run and step, the integration method, the webhook source. */
  sourceRef?: string | null | undefined;
  requestId?: string | null | undefined;
  traceId?: string | null | undefined;
  // defect:multi-tenant
  /** Whose error it was. Without one, only operators with database access see it. */
  orgId?: string | null | undefined;
  // defect:end multi-tenant
  error: unknown;
  /** Extra detail, such as a vendor status code. Never an action's input: link with requestId. */
  context?: Record<string, unknown>;
  /** Values that must not be stored, such as redacted fields and sensitive columns. */
  secrets?: Iterable<string>;
};

let target: pg.Pool | undefined;

/**
 * Sends error reports to `defect.error_log` through this pool, outside any transaction, so a
 * rollback keeps them. Without it, and whenever the insert fails, they are only logged.
 * @public The server calls this at boot, and tests that read the error log call it too.
 */
export function installErrorLog(pool: pg.Pool | undefined): void {
  target = pool;
}

/** The first stack frame, without the folder the app runs from, so a deploy keeps fingerprints. */
function location(stack: string | undefined): string {
  const frame = stack
    ?.split("\n")
    .slice(1)
    .find((line) => line.trim().startsWith("at "));
  if (!frame) return "";
  const where = /\(?((?:file:\/\/)?[^()\s]+):(\d+):\d+\)?$/.exec(frame.trim());
  if (!where) return frame.trim();
  const file = (where[1] ?? "")
    .replace(/^file:\/\//, "")
    .replace(process.cwd(), "")
    .replace(/^\//, "");
  return `${file}:${where[2] ?? ""}`;
}

function describe(error: unknown): { type: string; message: string; stack: string | undefined } {
  if (error instanceof Error) return { type: error.name, message: error.message, stack: error.stack };
  return { type: typeof error, message: typeof error === "string" ? error : JSON.stringify(error), stack: undefined };
}

function scrub(text: string, secrets: readonly string[]): string {
  let clean = text;
  for (const secret of secrets) clean = clean.replaceAll(secret, REDACTED);
  return clean;
}

/** Records an error in `defect.error_log` and the JSON log. Never throws. */
export async function reportError(report: ErrorReport): Promise<void> {
  // Short values would match too much unrelated text, and cannot be told apart from it anyway.
  // Longest first, so a value that contains another is replaced whole.
  const secrets = [...new Set(report.secrets ?? [])]
    .filter((secret) => secret.length >= 4)
    .toSorted((a, b) => b.length - a.length);
  const described = describe(report.error);
  const message = scrub(described.message, secrets);
  const stack = described.stack === undefined ? null : scrub(described.stack, secrets);
  const context = report.context ? JSON.parse(scrub(JSON.stringify(report.context), secrets)) : null;
  // Faults of every vendor come from the same line of the HTTP client, so the method tells them apart.
  const port = report.source === "integration" ? `\n${report.sourceRef ?? ""}` : "";
  const fingerprint = createHash("sha256")
    .update(`${described.type}\n${location(described.stack)}${port}`)
    .digest("hex")
    .slice(0, 16);
  const entry = {
    source: report.source,
    sourceRef: report.sourceRef ?? undefined,
    requestId: report.requestId ?? undefined,
    traceId: report.traceId ?? undefined,
    errorType: described.type,
    fingerprint,
  };
  log("error", message, { ...entry, stack: stack ?? undefined, context: context ?? undefined });
  if (!target) return;
  try {
    const row = {
      id: randomUUID(),
      created_at: new Date(),
      // defect:multi-tenant
      org_id: report.orgId ?? null,
      // defect:end multi-tenant
      source: report.source,
      source_ref: report.sourceRef ?? null,
      request_id: report.requestId ?? null,
      trace_id: report.traceId ?? null,
      fingerprint,
      error_type: described.type,
      message,
      stack,
      context: context === null ? null : JSON.stringify(context),
    };
    const slots = Object.keys(row).map((_, index) => `$${index + 1}`);
    await target.query(
      `INSERT INTO defect.error_log (${Object.keys(row).join(", ")}) VALUES (${slots.join(", ")})`,
      Object.values(row),
    );
  } catch (cause) {
    log("error", "could not write the error log", { error: cause, fingerprint });
  }
}
