import type { Auth } from "../auth.js";
// defect:multi-tenant
import type pg from "pg";
import { resolveOrg } from "../core/tenancy.js";
// defect:end multi-tenant

export type ActorOptions = {
  auth: Auth;
  testAuth: boolean;
  // defect:multi-tenant
  pool: pg.Pool;
  // defect:end multi-tenant
};

/**
 * Debugging details about the caller for the action log. `x-defect-client` is set by the
 * generated client; other callers are described by their user agent. `ip` is what `clientAddress`
 * worked out, and also what anonymous callers are limited by. Never used for permissions.
 */
export function callerDetails(headers: Headers): { client: string | null; ip: string | null } {
  const userAgent = headers.get("user-agent")?.split(" ")[0] ?? null;
  return {
    client: headers.get("x-defect-client")?.slice(0, 200) ?? userAgent,
    ip: headers.get("x-forwarded-for"),
  };
}

export async function resolveActor(headers: Headers, options: ActorOptions): Promise<string | null> {
  if (options.testAuth) {
    const actor = headers.get("x-defect-actor");
    if (actor) return actor;
  }
  const session = await options.auth.api.getSession({ headers });
  return session?.user.id ?? null;
}
// defect:multi-tenant

/** The organisation a call acts in, for a caller `resolveActor` or `resolveMcpActor` has identified. */
export async function callerOrg(
  headers: Headers,
  actorId: string | null,
  options: ActorOptions,
): Promise<string | null> {
  const named = headers.get("x-defect-org");
  if (named || !actorId) return resolveOrg(options.pool, actorId, named);
  const session = await options.auth.api.getSession({ headers });
  const active = session?.user.id === actorId ? session.session.activeOrganizationId : null;
  return (active ? await resolveOrg(options.pool, actorId, active) : null) ?? resolveOrg(options.pool, actorId, null);
}
// defect:end multi-tenant
