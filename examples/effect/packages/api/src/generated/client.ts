// Generated from actions/. Do not edit by hand.

export type Actions = {
  "health.get": {
    kind: "read";
    input: { "ping": string };
    output: { "status": "ok"; "ping": string };
  };
  "invoices.approve": {
    kind: "write";
    input: { "invoiceId": string };
    output: { "invoiceId": string; "status": "approved"; "approvedBy": string };
  };
  "invoices.markPaid": {
    kind: "write";
    input: { "invoiceId": string; "chargeId": string };
    output: { "invoiceId": string; "status": "paid" };
  };
};

export type ErrorCode = "invalid_input" | "idempotency_required" | "unauthenticated" | "forbidden" | "not_found" | "conflict" | "too_large" | "internal" | "deadline_exceeded";

export type ActionResult<T> = { ok: true; value: T } | { ok: false; error: { code: ErrorCode; message: string } };

type Arguments<K extends keyof Actions> = Actions[K]["kind"] extends "write"
  ? [input: Actions[K]["input"], idempotencyKey: string]
  : [input: Actions[K]["input"]];

function isActionResult<T>(value: unknown): value is ActionResult<T> {
  return typeof value === "object" && value !== null && "ok" in value;
}

export function createClient(baseUrl: string, getHeaders?: () => Record<string, string>) {
  return {
    async call<K extends keyof Actions>(name: K, ...args: Arguments<K>): Promise<ActionResult<Actions[K]["output"]>> {
      const [input, idempotencyKey] = args;
      const headers: Record<string, string> = { "content-type": "application/json", ...getHeaders?.() };
      if (idempotencyKey) headers["idempotency-key"] = idempotencyKey;
      const response = await fetch(`${baseUrl}/actions/${name}`, {
        method: "POST",
        headers,
        credentials: "include",
        body: JSON.stringify(input),
      });
      const body: unknown = await response.json().catch(() => null);
      return isActionResult<Actions[K]["output"]>(body)
        ? body
        : { ok: false, error: { code: "internal", message: `Unexpected response (${response.status})` } };
    },
  };
}
