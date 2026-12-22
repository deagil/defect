// Generated from actions/. Do not edit by hand.

export type Actions = {
  "errors.list": {
    kind: "read";
    input: { "fingerprint"?: string; "limit"?: number };
    output: { "groups": Array<{ "fingerprint": string; "errorType": string; "source": string; "lastMessage": string; "count": number; "firstSeen": string; "lastSeen": string }>; "occurrences": Array<{ "id": string; "createdAt": string; "source": string; "sourceRef": string | null; "requestId": string | null; "traceId": string | null; "message": string; "stack": string | null; "context": unknown }> };
    errors: never;
  };
  "health.get": {
    kind: "read";
    input: { "ping": string };
    output: { "status": "ok"; "ping": string };
    errors: never;
  };
  "invoices.approve": {
    kind: "write";
    input: { "invoiceId": string };
    output: { "invoiceId": string; "status": "approved"; "approvedBy": string };
    errors: { code: "InvoiceInWrongStatus"; message: string; details: { "invoiceId": string; "status": string } };
  };
  "invoices.cancel": {
    kind: "write";
    input: { "invoiceId": string };
    output: { "invoiceId": string; "status": "cancelled" };
    errors: { code: "InvoiceInWrongStatus"; message: string; details: { "invoiceId": string; "status": string } };
  };
  "invoices.list": {
    kind: "read";
    input: { "status"?: "open" | "approved" | "paid" | "cancelled" | "payment_failed" | "payment_unknown"; "limit"?: number };
    output: { "invoices": Array<{ "id": string; "status": "open" | "approved" | "paid" | "cancelled" | "payment_failed" | "payment_unknown"; "amountCents": number }> };
    errors: never;
  };
  "invoices.markPaid": {
    kind: "write";
    input: { "invoiceId": string; "chargeId": string };
    output: { "invoiceId": string; "status": "paid" };
    errors: { code: "InvoiceInWrongStatus"; message: string; details: { "invoiceId": string; "status": string } };
  };
  "invoices.recordProblem": {
    kind: "write";
    input: { "invoiceId": string; "outcome": "failed" | "unknown"; "note": string };
    output: { "invoiceId": string; "status": string };
    errors: never;
  };
  "roles.assign": {
    kind: "write";
    input: { "userId": string; "role": string };
    output: { "userId": string; "role": string };
    errors: never;
  };
  "roles.list": {
    kind: "read";
    input: Record<string, unknown>;
    output: { "roles": Array<{ "name": string; "description": string; "managed": boolean; "permissions": Array<string>; "holders": Array<string> }>; "permissions": Array<string> };
    errors: never;
  };
  "roles.save": {
    kind: "write";
    input: { "name": string; "description"?: string; "permissions": Array<string> };
    output: { "name": string; "permissions": Array<string> };
    errors: never;
  };
  "roles.unassign": {
    kind: "write";
    input: { "userId": string; "role": string };
    output: { "userId": string; "role": string; "removed": boolean };
    errors: never;
  };
};

export type ErrorCode = "invalid_input" | "idempotency_required" | "unauthenticated" | "forbidden" | "not_found" | "conflict" | "too_large" | "internal" | "deadline_exceeded";

/** `E` is the errors the action declares. Narrow on `error.code` to read their `details`. */
export type ActionResult<T, E = never> =
  | { ok: true; value: T }
  | { ok: false; error: { code: ErrorCode; message: string } | E };

type ResultOf<K extends keyof Actions> = ActionResult<Actions[K]["output"], Actions[K]["errors"]>;

type Arguments<K extends keyof Actions> = Actions[K]["kind"] extends "write"
  ? [input: Actions[K]["input"], idempotencyKey: string]
  : [input: Actions[K]["input"]];

function isActionResult<K extends keyof Actions>(value: unknown): value is ResultOf<K> {
  return typeof value === "object" && value !== null && "ok" in value;
}

/**
 * `describeClient` names the caller in the server's action log, such as `web /invoices`. It is a
 * debugging hint and never grants anything.
 */
export function createClient(
  baseUrl: string,
  getHeaders?: () => Record<string, string>,
  describeClient: () => string = () => "dstack-client",
) {
  return {
    async call<K extends keyof Actions>(name: K, ...args: Arguments<K>): Promise<ResultOf<K>> {
      const [input, idempotencyKey] = args;
      const headers: Record<string, string> = {
        "content-type": "application/json",
        "x-dstack-client": describeClient(),
        ...getHeaders?.(),
      };
      if (idempotencyKey) headers["idempotency-key"] = idempotencyKey;
      const response = await fetch(`${baseUrl}/actions/${name}`, {
        method: "POST",
        headers,
        credentials: "include",
        body: JSON.stringify(input),
      });
      const body: unknown = await response.json().catch(() => null);
      return isActionResult<K>(body)
        ? body
        : { ok: false, error: { code: "internal", message: `Unexpected response (${response.status})` } };
    },
  };
}
