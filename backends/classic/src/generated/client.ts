export type ActionResult<T> = { ok: true; value: T } | { ok: false; error: { code: string; message: string } };

function isActionResult<T>(value: unknown): value is ActionResult<T> {
  return typeof value === "object" && value !== null && "ok" in value;
}

export function createClient(baseUrl: string, getHeaders?: () => Record<string, string>) {
  return {
    async call<T>(name: string, input: unknown, idempotencyKey?: string): Promise<ActionResult<T>> {
      const headers: Record<string, string> = {
        "content-type": "application/json",
        ...getHeaders?.(),
      };
      if (idempotencyKey) headers["idempotency-key"] = idempotencyKey;
      const response = await fetch(`${baseUrl}/actions/${name}`, {
        method: "POST",
        headers,
        body: JSON.stringify(input),
      });
      const body: unknown = await response.json();
      if (!isActionResult<T>(body)) {
        return { ok: false, error: { code: "internal", message: "Invalid action response" } };
      }
      return body;
    },
  };
}
