import { APP_NAME } from "../app-info.js";
import { render } from "./layout.js";

/**
 * The pages of the web app that links open. Each gets its secret after the `#`, which browsers do not
 * send, so it is in no server's or proxy's log.
 */
const PAGES = {
  /** Gets `token`. Sends it with `newPassword` to POST /api/auth/reset-password. */
  resetPassword: "/reset-password",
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
