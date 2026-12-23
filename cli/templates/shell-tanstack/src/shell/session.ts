import { useQuery } from "@tanstack/react-query";
import { authClient } from "@/lib/auth";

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
