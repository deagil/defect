import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { authClient } from "@/lib/auth";
import { answerOf, sessionKey } from "@/shell/session";
import { Alone } from "./alone";
import { FormError, TextField, textOf } from "./form";

const organisationKey = ["organisation"] as const;

/**
 * The organisation the person is working in, with its members and invitations. Null when they are in
 * none. Someone who has just signed in is put in the first of theirs.
 */
export const useOrganisation = () =>
  useQuery({
    queryKey: organisationKey,
    queryFn: async () => {
      const current = await answerOf(authClient.organization.getFullOrganization());
      if (current) return current;
      const [first] = (await answerOf(authClient.organization.list())) ?? [];
      if (!first) return null;
      await answerOf(authClient.organization.setActive({ organizationId: first.id }));
      return answerOf(authClient.organization.getFullOrganization());
    },
  });

/** Loads the organisation again, after someone joined, left or changed role. */
export function useRefreshOrganisation(): () => Promise<void> {
  const queryClient = useQueryClient();
  return async () => {
    await queryClient.invalidateQueries({ queryKey: organisationKey });
    await queryClient.invalidateQueries({ queryKey: ["roles"] });
  };
}

/** Part of an organisation's address, which has to differ from everyone else's. */
const slugOf = (name: string): string =>
  `${name
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, "-")
    .replaceAll(/^-|-$/g, "")}-${crypto.randomUUID().slice(0, 8)}`;

/** For someone who is in no organisation yet. Whoever makes one is its admin. */
export function FirstOrganisation() {
  const queryClient = useQueryClient();
  const create = useMutation({
    mutationFn: (name: string) => answerOf(authClient.organization.create({ name, slug: slugOf(name) })),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: sessionKey });
      await queryClient.invalidateQueries({ queryKey: organisationKey });
    },
  });
  return (
    <Alone title="Name your organisation" description="You can invite the others once you are in.">
      <form
        className="grid gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          create.mutate(textOf(new FormData(event.currentTarget), "name"));
        }}
      >
        <TextField name="name" label="Name" autoComplete="organization" required autoFocus />
        <FormError error={create.error} />
        <Button type="submit" size="lg" disabled={create.isPending}>
          Continue
        </Button>
      </form>
    </Alone>
  );
}
