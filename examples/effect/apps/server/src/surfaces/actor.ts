import type { Auth } from "../auth.js";

export type ActorOptions = { auth: Auth; testAuth: boolean };

export async function resolveActor(headers: Headers, options: ActorOptions): Promise<string | null> {
  if (options.testAuth) {
    const actor = headers.get("x-dstack-actor");
    if (actor) return actor;
  }
  const session = await options.auth.api.getSession({ headers });
  return session?.user.id ?? null;
}
