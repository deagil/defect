import { useNavigate, useRouter } from "@tanstack/react-router";
import { useEffect } from "react";

const SIGN_IN = "/sign-in";

/** Sends someone who is not signed in to do that, and back here after. */
export function ToSignIn() {
  const { history } = useRouter();
  const navigate = useNavigate();
  useEffect(() => {
    const { href, pathname } = history.location;
    // This can run once more on the way there, when the address is the sign-in page's own.
    if (pathname !== SIGN_IN) void navigate({ to: SIGN_IN, search: { next: href }, replace: true });
  }, [history, navigate]);
  return null;
}
