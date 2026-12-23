"use client";

import { useState } from "react";
import { Flow, type QuestionConfig } from "@/components/flow/flow";
import { Button } from "@/components/ui/button";
import { authClient } from "@/lib/auth";
import { nextPage } from "@/lib/next-page";

type Answers = {
  email?: string;
  /** Which way this person proves who they are. Not asked, but decided on the way. */
  method?: "code" | "password";
  code?: string;
  password?: string;
  /** Making an account with a password. With a code, there is no difference to the person. */
  creating?: boolean;
  name?: string;
  /** Signed in with a code, and has not said what to call them. */
  nameless?: boolean;
  /** The address the last code went to, so that going back and forth does not send another. */
  sentTo?: string;
};

type Refusal = { status: number; code?: string | undefined };

const MESSAGES: Partial<Record<string, string>> = {
  INVALID_EMAIL_OR_PASSWORD: "That email and password do not match.",
  INVALID_OTP: "That code is not right. Check it, or ask for a new one.",
  OTP_EXPIRED: "That code has run out. Ask for a new one.",
  TOO_MANY_ATTEMPTS: "That was one try too many for this code. Ask for a new one.",
  PASSWORD_TOO_SHORT: "Use at least 8 characters.",
  PASSWORD_TOO_LONG: "Use no more than 128 characters.",
  USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL: "There is an account with that email already. Go back, and sign in to it.",
};

function explain({ status, code }: Refusal): string {
  if (status === 429) return "Too many tries. Wait a minute, and try again.";
  return MESSAGES[code ?? ""] ?? "Something went wrong. Try again.";
}

async function sendCode(email: string): Promise<string | Partial<Answers>> {
  const { error } = await authClient.emailOtp.sendVerificationOtp({ email, type: "sign-in" });
  if (!error) return { method: "code", sentTo: email };
  // The app has no email feature, so it cannot send codes.
  return error.status === 404 ? { method: "password" } : explain(error);
}

/** Signs someone in, or up: an email address, then a code sent to it, or a password. */
export function SignIn() {
  const [answers, setAnswers] = useState<Answers>({});
  const [notice, setNotice] = useState("");
  const change = (changes: Partial<Answers>) => setAnswers((current) => ({ ...current, ...changes }));

  const sendAgain = async (email: string) => {
    setNotice("Sending…");
    const outcome = await sendCode(email);
    setNotice(typeof outcome === "string" ? outcome : "We sent a new code. The old one no longer works.");
    if (typeof outcome === "object") change(outcome);
  };

  const questions: QuestionConfig<Answers>[] = [
    {
      id: "email",
      type: "email",
      title: "Sign in to defect-app",
      description: "Enter your email address. If you are new here, this makes your account.",
      placeholder: "ada@example.com",
      autoComplete: "username",
      onContinue: async ({ email = "", sentTo, method }) => {
        const address = email.trim();
        setNotice("");
        if (method && sentTo === address) return { email: address };
        const outcome = await sendCode(address);
        return typeof outcome === "string" ? outcome : { ...outcome, email: address };
      },
    },
    {
      id: "code",
      type: "otp",
      title: "Check your email",
      description: ({ email }) => `We sent a six-digit code to ${email}. It works for five minutes.`,
      condition: ({ method }) => method === "code",
      // A code works once.
      oneWay: true,
      onContinue: async ({ email = "", code = "" }) => {
        setNotice("");
        const { data, error } = await authClient.signIn.emailOtp({ email, otp: code });
        return error ? explain(error) : { nameless: !data.user.name };
      },
      footer: ({ email = "" }) => (
        <>
          <Button onClick={() => void sendAgain(email)} size="sm" type="button" variant="secondary">
            Send a new code
          </Button>
          <Button onClick={() => change({ method: "password" })} size="sm" type="button" variant="ghost">
            Use a password instead
          </Button>
          <p className="w-full" role="status">
            {notice}
          </p>
        </>
      ),
    },
    {
      id: "password",
      type: "password",
      title: ({ creating }) => (creating ? "Choose a password" : "Enter your password"),
      description: ({ creating, email }) => (creating ? "Use at least 8 characters." : `For ${email}.`),
      condition: ({ method }) => method === "password",
      autoComplete: answers.creating ? "new-password" : "current-password",
      onContinue: async ({ creating, email = "", password = "" }) => {
        if (creating) return password.length < 8 ? "Use at least 8 characters." : undefined;
        const { error } = await authClient.signIn.email({ email, password });
        return error ? explain(error) : undefined;
      },
      footer: ({ creating = false, sentTo }) => (
        <>
          <Button onClick={() => change({ creating: !creating })} size="sm" type="button" variant="secondary">
            {creating ? "I have an account" : "Create an account"}
          </Button>
          {sentTo && (
            <Button onClick={() => change({ method: "code", creating: false })} size="sm" type="button" variant="ghost">
              Use a code instead
            </Button>
          )}
        </>
      ),
    },
    // More to ask someone new, such as their role or team, goes after this one.
    {
      id: "name",
      type: "text",
      title: "What should we call you?",
      placeholder: "Ada Lovelace",
      autoComplete: "name",
      condition: ({ creating, nameless, method }) => (method === "code" ? nameless : creating) ?? false,
      onContinue: async ({ creating, email = "", password = "", name = "" }) => {
        const { error } = creating
          ? await authClient.signUp.email({ email, password, name: name.trim() })
          : await authClient.updateUser({ name: name.trim() });
        return error ? explain(error) : undefined;
      },
    },
  ];

  return (
    <Flow
      attributes={answers}
      autoFocus
      label="Sign in"
      logo={<p className="font-semibold">defect-app</p>}
      onAttributeChange={setAnswers}
      // A whole new page, so nothing stays on screen from before signing in.
      onComplete={() => window.location.assign(nextPage(window.location.href))}
      questions={questions}
    />
  );
}
