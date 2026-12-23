import { useMutation, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { type FormEvent, useState } from "react";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";
import { authClient } from "@/lib/auth";
import { answerOf, sessionKey, useSession } from "@/shell/session";
import { runCommand } from "@/shell/commands";
import { FormError, passwordOf, Section, TextField, textOf } from "@/shell/form";
import { Page } from "@/shell/page";
import { DialogActions, ResponsiveDialog } from "@/shell/responsive-dialog";

export const Route = createFileRoute("/_app/settings/account")({
  component: Account,
  staticData: { title: "Account" },
});

/** The shortest password better-auth takes. */
const SHORTEST = 8;

function Account() {
  const [changing, setChanging] = useState(false);
  return (
    <Page>
      <Section title="Profile" description="Others see your name.">
        <Profile />
      </Section>
      <Section title="Password" description="Changing it signs you out everywhere else.">
        <Button variant="outline" onClick={() => setChanging(true)}>
          Change password
        </Button>
      </Section>
      <Section title="This device">
        <Button variant="outline" onClick={() => void runCommand("account.signOut")}>
          Sign out
        </Button>
      </Section>
      <ResponsiveDialog open={changing} onOpenChange={setChanging} title="Change your password">
        <Password onDone={() => setChanging(false)} />
      </ResponsiveDialog>
    </Page>
  );
}

function Profile() {
  const queryClient = useQueryClient();
  const person = useSession().data?.user;
  const save = useMutation({
    mutationFn: (name: string) => answerOf(authClient.updateUser({ name })),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: sessionKey });
      toast.success("Saved");
    },
  });
  if (!person) return null;
  return (
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        save.mutate(textOf(new FormData(event.currentTarget), "name"));
      }}
    >
      <TextField name="name" label="Name" autoComplete="name" defaultValue={person.name} required />
      <TextField name="email" label="Email" type="email" value={person.email} readOnly />
      <FormError error={save.error} />
      <Button type="submit" className="justify-self-start" disabled={save.isPending}>
        Save
      </Button>
    </form>
  );
}

function Password({ onDone }: { onDone: () => void }) {
  const change = useMutation({
    mutationFn: (passwords: { currentPassword: string; newPassword: string }) =>
      answerOf(authClient.changePassword({ ...passwords, revokeOtherSessions: true })),
  });
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const entered = new FormData(event.currentTarget);
    const passwords = { currentPassword: passwordOf(entered, "current"), newPassword: passwordOf(entered, "new") };
    change.mutate(passwords, {
      onSuccess: () => {
        toast.success("Password changed");
        onDone();
      },
    });
  };
  return (
    <form className="grid gap-4" onSubmit={submit}>
      <TextField name="current" label="Current password" type="password" autoComplete="current-password" required />
      <TextField
        name="new"
        label="New password"
        type="password"
        autoComplete="new-password"
        minLength={SHORTEST}
        hint={`At least ${SHORTEST} characters.`}
        required
      />
      <FormError error={change.error} />
      <DialogActions>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={change.isPending}>
          Change password
        </Button>
      </DialogActions>
    </form>
  );
}
