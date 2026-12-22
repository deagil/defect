import type { Auth } from "../auth.js";

export type ActorOptions = {
  auth: Auth;
  testAuth: boolean;
};

/**
 * Debugging details about the caller for the action log. `x-dstack-client` is set by the
 * generated client; other callers are described by their user agent. `ip` is what `clientAddress`
 * worked out, and also what anonymous callers are limited by. Never used for permissions.
 */
export function callerDetails(headers: Headers): { client: string | null; ip: string | null } {
  const userAgent = headers.get("user-agent")?.split(" ")[0] ?? null;
  return {
    client: headers.get("x-dstack-client")?.slice(0, 200) ?? userAgent,
    ip: headers.get("x-forwarded-for"),
  };
}

export async function resolveActor(headers: Headers, options: ActorOptions): Promise<string | null> {
  if (options.testAuth) {
    const actor = headers.get("x-dstack-actor");
    if (actor) return actor;
  }
  const session = await options.auth.api.getSession({ headers });
  return session?.user.id ?? null;
}
