import { useMutation, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, useRouter } from "@tanstack/react-router";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { answerOf, authClient, safeNext } from "@/lib/auth";
import { Alone } from "@/shell/alone";
import { appName } from "@/shell/app";
import { FormError, passwordOf, TextField, textOf } from "@/shell/form";

/** `next` is where the person was going. */
export const Route = createFileRoute("/sign-in")({
  component: SignIn,
  validateSearch: (search): { next?: string } => (typeof search.next === "string" ? { next: search.next } : {}),
});

type Entered = { name: string; email: string; password: string };

function SignIn() {
  const { next } = Route.useSearch();
  const { history } = useRouter();
  const queryClient = useQueryClient();
  const [isNew, setIsNew] = useState(false);
  const enter = useMutation({
    mutationFn: async ({ name, email, password }: Entered) => {
      if (isNew) await answerOf(authClient.signUp.email({ name, email, password }));
      else await answerOf(authClient.signIn.email({ email, password }));
    },
    onSuccess: () => {
      queryClient.clear();
      history.push(safeNext(next));
    },
  });
  return (
    <Alone title={isNew ? `Create your ${appName} account` : `Sign in to ${appName}`}>
      <form
        className="grid gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          enter.mutate({
            name: textOf(form, "name"),
            email: textOf(form, "email"),
            password: passwordOf(form, "password"),
          });
        }}
      >
        {isNew && <TextField name="name" label="Name" autoComplete="name" required />}
        <TextField name="email" label="Email" type="email" autoComplete="username" required />
        <TextField
          name="password"
          label="Password"
          type="password"
          autoComplete={isNew ? "new-password" : "current-password"}
          minLength={isNew ? 8 : undefined}
          hint={isNew ? "At least 8 characters." : undefined}
          required
        />
        <FormError error={enter.error} />
        <Button type="submit" size="lg" disabled={enter.isPending}>
          {isNew ? "Create account" : "Sign in"}
        </Button>
        <Button
          type="button"
          variant="link"
          onClick={() => {
            enter.reset();
            setIsNew(!isNew);
          }}
        >
          {isNew ? "I have an account" : "Create an account"}
        </Button>
      </form>
    </Alone>
  );
}
