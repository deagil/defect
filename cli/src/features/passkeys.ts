import { type Feature, server } from "./feature.js";

export const passkeys: Feature = {
  name: "passkeys",
  title: "Passkeys",
  summary: "Sign-in with passkeys (WebAuthn) alongside email and password",
  onByDefault: false,
  files: () => [server("tests/integration/passkeys.test.ts"), server("tests/support/webauthn.ts")],
  regions: () => [server("src/auth.ts")],
  env: () => `# Passkeys belong to the site at BETTER_AUTH_URL. List any other origin that offers them,
# such as a web app on its own domain, comma separated.
PASSKEY_ORIGINS=
`,
  serverPackages: () => ({ dependencies: ["@better-auth/passkey"] }),
};
