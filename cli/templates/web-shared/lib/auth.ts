import { emailOTPClient } from "better-auth/client/plugins";
import { createAuthClient } from "better-auth/react";

/** Signing in and out, and who is signed in. Add the client half of each better-auth plugin you use here. */
export const authClient = createAuthClient({ plugins: [emailOTPClient()] });
