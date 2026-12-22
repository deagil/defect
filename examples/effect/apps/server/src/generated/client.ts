// Generated from actions/. Do not edit by hand.

export type Actions = {
  "errors.list": {
    kind: "read";
    input: { "fingerprint"?: string; "cursor"?: string; "limit"?: number };
    output: { "groups": Array<{ "fingerprint": string; "errorType": string; "source": string; "lastMessage": string; "count": number; "firstSeen": string; "lastSeen": string }>; "occurrences": Array<{ "id": string; "createdAt": string; "source": string; "sourceRef": string | null; "requestId": string | null; "traceId": string | null; "message": string; "stack": string | null; "context": unknown }>; "nextCursor": string | null };
    errors: never;
  };
  "files.create": {
    kind: "write";
    input: { "name": string; "contentType"?: string; "sizeBytes": number };
    output: { "fileId": string };
    errors: never;
  };
  "files.delete": {
    kind: "write";
    input: { "fileId": string };
    output: { "fileId": string };
    errors: never;
  };
  "files.downloadLink": {
    kind: "read";
    input: { "fileId": string };
    output: { "url": string; "expiresAt": string };
    errors: never;
  };
  "files.finish": {
    kind: "write";
    input: { "fileId": string };
    output: { "fileId": string };
    errors: never;
  };
  "files.forget": {
    kind: "write";
    input: { "fileId": string };
    output: { "fileId": string };
    errors: never;
  };
  "files.leftovers": {
    kind: "read";
    input: Record<string, unknown>;
    output: { "files": Array<{ "fileId": string; "key": string }> };
    errors: never;
  };
  "files.list": {
    kind: "read";
    input: { "cursor"?: string; "limit"?: number };
    output: { "files": Array<{ "fileId": string; "name": string; "contentType": string; "sizeBytes": number; "uploadedBy": string; "createdAt": string }>; "nextCursor": string | null };
    errors: never;
  };
  "files.uploadLink": {
    kind: "read";
    input: { "fileId": string };
    output: { "url": string; "headers": Record<string, string>; "expiresAt": string };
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
    input: { "status"?: "open" | "approved" | "paid" | "cancelled" | "payment_failed" | "payment_unknown"; "cursor"?: string; "limit"?: number };
    output: { "invoices": Array<{ "id": string; "status": "open" | "approved" | "paid" | "cancelled" | "payment_failed" | "payment_unknown"; "amountCents": number; "paymentNote"?: string | null }>; "nextCursor": string | null };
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

export type ErrorCode = "invalid_input" | "idempotency_required" | "unauthenticated" | "forbidden" | "not_found" | "conflict" | "too_large" | "result_too_large" | "rate_limited" | "internal" | "deadline_exceeded";

/** `E` is the errors the action declares. Narrow on `error.code` to read their `details`. */
export type ActionResult<T, E = never> =
  | { ok: true; value: T }
  | { ok: false; error: { code: ErrorCode; message: string } | E };

type OutputOf<K extends keyof Actions> = Actions[K]["output"];
type Refusal<K extends keyof Actions> = { code: ErrorCode; message: string } | Actions[K]["errors"];

type ResultOf<K extends keyof Actions> = ActionResult<OutputOf<K>, Actions[K]["errors"]>;

type Arguments<K extends keyof Actions> = Actions[K]["kind"] extends "write"
  ? [input: Actions[K]["input"], idempotencyKey: string]
  : [input: Actions[K]["input"]];

/** Where each action lives. Inputs that are not in the path go in the query or the body. */
const routes: Record<keyof Actions, string> = {
  "errors.list": "GET /errors",
  "files.create": "POST /files",
  "files.delete": "DELETE /files/:fileId",
  "files.downloadLink": "GET /files/:fileId/download-link",
  "files.finish": "POST /files/:fileId/finish",
  "files.forget": "POST /files/:fileId/forget",
  "files.leftovers": "GET /files/leftovers",
  "files.list": "GET /files",
  "files.uploadLink": "GET /files/:fileId/upload-link",
  "health.get": "GET /health",
  "invoices.approve": "POST /invoices/:invoiceId/approve",
  "invoices.cancel": "POST /invoices/:invoiceId/cancel",
  "invoices.list": "GET /invoices",
  "invoices.markPaid": "POST /invoices/:invoiceId/payment",
  "invoices.recordProblem": "POST /invoices/:invoiceId/problem",
  "roles.assign": "POST /users/:userId/roles",
  "roles.list": "GET /roles",
  "roles.save": "PUT /roles/:name",
  "roles.unassign": "DELETE /users/:userId/roles/:role",
};

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;

// The server checks what it sends against the schemas these types come from, so only its presence is checked.
const isOutput = <K extends keyof Actions>(value: unknown): value is OutputOf<K> => value !== undefined;
const isRefusal = <K extends keyof Actions>(value: unknown): value is Refusal<K> => isObject(value) && "code" in value;

/** In the query, a list repeats its name. */
function toQuery(input: Record<string, unknown>): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(input)) {
    for (const each of Array.isArray(value) ? value : [value]) if (each !== undefined) query.append(key, String(each));
  }
  return query.size > 0 ? `?${query.toString()}` : "";
}

function toRequest(route: string, input: Record<string, unknown>): { method: string; path: string; body?: string } {
  const [method = "", pattern = ""] = route.split(" ");
  const rest = { ...input };
  const path = pattern.replaceAll(/:([^/]+)/g, (_match, key: string) => {
    const value = rest[key];
    delete rest[key];
    return encodeURIComponent(String(value));
  });
  if (method === "GET" || method === "DELETE") return { method, path: `${path}${toQuery(rest)}` };
  return { method, path, body: JSON.stringify(rest) };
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
      const { method, path, body } = toRequest(routes[name], input);
      const response = await fetch(`${baseUrl}/api/v1${path}`, {
        method,
        headers,
        credentials: "include",
        ...(body === undefined ? {} : { body }),
      });
      const answer: unknown = response.status === 204 ? null : await response.json().catch(() => undefined);
      if (response.ok && isOutput<K>(answer)) return { ok: true, value: answer };
      if (isObject(answer) && isRefusal<K>(answer.error)) return { ok: false, error: answer.error };
      return { ok: false, error: { code: "internal", message: `Unexpected response (${response.status})` } };
    },
  };
}
