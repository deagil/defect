export type ActionResult<T> = { ok: true; value: T } | { ok: false; error: { code: string; message: string } };

export function createClient(baseUrl: string) {
  return {
    async call<T>(name: string, input: unknown, idempotencyKey?: string): Promise<ActionResult<T>> {
      const headers: Record<string, string> = { "content-type": "application/json" };
      if (idempotencyKey) headers["idempotency-key"] = idempotencyKey;
      const response = await fetch(`${baseUrl}/actions/${name}`, {
        method: "POST",
        headers,
        body: JSON.stringify(input),
      });
      return (await response.json()) as ActionResult<T>;
    },
  };
}
