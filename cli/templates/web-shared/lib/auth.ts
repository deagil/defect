// defect:multi-tenant
import { emailOTPClient, organizationClient } from "better-auth/client/plugins";
// defect:end multi-tenant
// defect:single-tenant
// import { emailOTPClient } from "better-auth/client/plugins";
// defect:end single-tenant
import { createAuthClient } from "better-auth/react";

// Signing in and out, and who is signed in. Add the client half of each better-auth plugin you use here.
// defect:multi-tenant
export const authClient = createAuthClient({ plugins: [emailOTPClient(), organizationClient()] });
// defect:end multi-tenant
// defect:single-tenant
// export const authClient = createAuthClient({ plugins: [emailOTPClient()] });
// defect:end single-tenant
