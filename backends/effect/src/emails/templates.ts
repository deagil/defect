import { APP_NAME } from "../app-info.js";
import { render } from "./layout.js";

/**
 * The pages of the web app that links open. Each gets its secret after the `#`, which browsers do not
 * send, so it is in no server's or proxy's log.
 */
const PAGES = {
  /** Gets `token`. Sends it with `newPassword` to POST /api/auth/reset-password. */
  resetPassword: "/reset-password",
  // defect:multi-tenant
  /** Gets `id`. Signed in, sends it as `invitationId` to POST /api/auth/organization/accept-invitation. */
  acceptInvitation: "/accept-invitation",
  // defect:end multi-tenant
};

export const resetPassword = (link: { site: string; token: string }) =>
  render({
    subject: `Reset your ${APP_NAME} password`,
    paragraphs: ["Someone asked to reset the password of your account. If it was you, choose a new one."],
    button: { label: "Choose a new password", url: `${link.site}${PAGES.resetPassword}#token=${link.token}` },
    note: "The link works once, for an hour. If you did not ask for this, ignore this email and your password stays the same.",
  });

/** The code is not in the subject, which a locked phone shows. */
export const signInCode = (code: string) =>
  render({
    subject: `Your ${APP_NAME} sign-in code`,
    paragraphs: [`Enter this code to sign in to ${APP_NAME}.`],
    code,
    note: "The code works once, for five minutes. Give it to nobody. If you did not ask for it, ignore this email.",
  });

/** The link goes to better-auth, which verifies the address and sends the person on to the app. */
export const verifyAddress = (url: string) =>
  render({
    subject: `Confirm your email address for ${APP_NAME}`,
    paragraphs: [`Confirm that this address is yours, to finish setting up your ${APP_NAME} account.`],
    button: { label: "Confirm my address", url },
    note: "The link works for an hour. If you did not sign up, ignore this email.",
  });
// defect:multi-tenant

/** A name someone chose, on one line and not long enough to pass for a message of its own. */
const short = (name: string) => {
  const line = name.replaceAll(/\s+/g, " ").trim();
  return line.length > 60 ? `${line.slice(0, 59)}…` : line;
};

export const invitation = (invited: { site: string; id: string; organisation: string; inviter: string }) => {
  const organisation = short(invited.organisation);
  return render({
    subject: `Join ${organisation} on ${APP_NAME}`,
    paragraphs: [
      `${short(invited.inviter)} invited you to join ${organisation} on ${APP_NAME}.`,
      "Sign in or sign up with this email address to accept.",
    ],
    button: { label: "See the invitation", url: `${invited.site}${PAGES.acceptInvitation}#id=${invited.id}` },
    note: "The invitation lasts seven days. If you were not expecting it, ignore this email.",
  });
};
// defect:end multi-tenant
