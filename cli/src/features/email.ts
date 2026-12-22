import { type Feature, server, servicePort } from "./feature.js";

export const email: Feature = {
  name: "email",
  title: "Email",
  summary: "Email through Resend: password reset, address verification and invitations",
  onByDefault: false,
  // A send that fails is tried again by a workflow.
  requires: ["workflows"],
  files: () => [
    server("src/auth-email.ts"),
    server("src/core/outbox.ts"),
    server("src/emails"),
    server("src/integrations/email.ts"),
    server("src/workflows/send-email.workflow.ts"),
    ...[1, 2, 3, 4].map((path) => server(`src/workflows/histories/send-email.${path}.json`)),
    server("tests/integration/email.test.ts"),
    server("tests/support/email-provider.ts"),
    server("tests/unit/email.test.ts"),
  ],
  regions: ({ manifest }) => [
    server("src/auth.ts"),
    server("src/server.ts"),
    server("src/integrations/index.ts"),
    server("src/workflows/index.ts"),
    server("tests/support/server.ts"),
    server("tests/unit/workflow-histories.test.ts"),
    ...(manifest.multiTenant ? [server("src/actions/org.invite.ts")] : []),
  ],
  env: ({ manifest }) => {
    const port = servicePort(manifest.name, "mailpit");
    return `# In development, email goes to Mailpit, which dev starts. Read it at http://localhost:${port}.
# Without MAILPIT_URL it is printed to the log.
MAILPIT_URL=http://127.0.0.1:${port}
# To send real email, verify a domain at https://resend.com and make an API key there. Outside
# development both are required.
# RESEND_API_KEY=
# EMAIL_FROM="My App <hello@example.com>"
`;
  },
  service: ({ manifest }) => `  # Catches the email the app sends. Read it on this port.
  mailpit:
    image: axllent/mailpit:v1.35.1
    ports:
      - 127.0.0.1:${servicePort(manifest.name, "mailpit")}:8025
`,
};
