import { useQuery } from "@tanstack/react-query";
import { createAuthClient } from "better-auth/client";
// defect:multi-tenant
import { organizationClient } from "better-auth/client/plugins";
// defect:end multi-tenant

// Signing in and out, and what better-auth knows about the person.
// defect:multi-tenant
export const authClient = createAuthClient({ plugins: [organizationClient()] });
// defect:end multi-tenant
// defect:single-tenant
// export const authClient = createAuthClient();
// defect:end single-tenant

type Answer<T> = { data: T; error: null } | { data: null; error: { message?: string | undefined; statusText: string } };

/** The answer, or an error with better-auth's message, as TanStack Query wants it. */
export async function answerOf<T>(request: Promise<Answer<T>>): Promise<T> {
  const { data, error } = await request;
  if (error) throw new Error(error.message ?? (error.statusText || "The server did not answer"));
  return data;
}

export const sessionKey = ["session"] as const;

/** Who is signed in. The data is null when nobody is. */
export const useSession = () =>
  useQuery({ queryKey: sessionKey, queryFn: () => answerOf(authClient.getSession()), staleTime: 60_000 });

/** Where to go after signing in: a page of this app, and never another site. */
export const safeNext = (next: string | undefined): string =>
  next !== undefined && /^\/(?![/\\])/.test(next) ? next : "/";
