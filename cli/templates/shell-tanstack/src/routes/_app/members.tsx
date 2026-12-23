import { useMutation, useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { type ReactNode, useId, useState } from "react";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { toast } from "@/components/ui/toast";
import { api } from "@/lib/api";
import { useSession } from "@/shell/session";
import { initialsOf } from "@/shell/account-menu";
import { defineCommand, useCommands } from "@/shell/commands";
import { FormError, TextField, textOf } from "@/shell/form";
import { useOrganisation, useRefreshOrganisation } from "@/shell/organisation";
import { Inspector, Page } from "@/shell/page";
import { DialogActions, ResponsiveDialog } from "@/shell/responsive-dialog";

export const Route = createFileRoute("/_app/members")({
  component: Members,
  staticData: { title: "Members" },
  validateSearch: (search): { member?: string } => (typeof search.member === "string" ? { member: search.member } : {}),
});

type Organisation = NonNullable<ReturnType<typeof useOrganisation>["data"]>;
type Member = Organisation["members"][number];
type Role = { name: string; description: string; holders: string[] };
type Draft = { email: string; role: string };

const USUAL_ROLE = "member";

/** The roles, for someone who may see them. Others get none, and the page shows no roles. */
const useRoles = () =>
  useQuery({
    queryKey: ["roles"],
    queryFn: async (): Promise<Role[]> => {
      const answer = await api.call("roles.list", {});
      if (answer.ok) return answer.value.roles;
      if (answer.error.code === "forbidden") return [];
      throw new Error(answer.error.message);
    },
  });

const rolesOf = (roles: Role[], userId: string): string[] =>
  roles.filter((role) => role.holders.includes(userId)).map((role) => role.name);

function Members() {
  const organisation = useOrganisation().data;
  const roles = useRoles();
  const navigate = Route.useNavigate();
  const { member: selectedId } = Route.useSearch();
  const [draft, setDraft] = useState<Draft>();
  const known = roles.data ?? [];
  // Someone who may not see the roles may not give them either. The API decides about each change.
  const manages = known.length > 0;

  useCommands([
    defineCommand({
      name: "members.invite",
      title: "Invite someone",
      label: { running: "Opening an invitation", done: "Opened an invitation" },
      description: "Opens the form that invites someone, filled in. The person at the screen sends it.",
      fields: {
        email: { description: "Who to invite", optional: true },
        role: { description: "The role they will hold", options: () => known.map((role) => role.name), optional: true },
      },
      run: ({ email = "", role = USUAL_ROLE }) => setDraft({ email, role }),
    }),
  ]);

  const members = organisation?.members ?? [];
  const invitations = (organisation?.invitations ?? []).filter((each) => each.status === "pending");
  const selected = members.find((member) => member.userId === selectedId);
  const close = () => void navigate({ search: {} });
  return (
    <Page
      description={organisation?.name}
      actions={
        manages && (
          <Button data-spot="invite" onClick={() => setDraft({ email: "", role: USUAL_ROLE })}>
            Invite
          </Button>
        )
      }
      inspector={
        <Inspector open={selected !== undefined} onClose={close} title={selected?.user.name ?? ""}>
          {selected && <Details key={selected.userId} member={selected} roles={known} onRemoved={close} />}
        </Inspector>
      }
    >
      <ul aria-label="Members" className="divide-y rounded-xl border">
        {members.map((member) => (
          <li key={member.userId} className="group">
            <button
              type="button"
              aria-pressed={member.userId === selectedId}
              className="flex w-full items-center gap-3 px-4 py-2.5 text-left group-first:rounded-t-xl group-last:rounded-b-xl hover:bg-muted/50 aria-pressed:bg-muted"
              onClick={() => void navigate({ search: { member: member.userId } })}
            >
              <Row name={member.user.name} email={member.user.email}>
                {roles.isPending && <Skeleton className="h-5 w-16" />}
                {rolesOf(known, member.userId).map((role) => (
                  <Badge key={role} variant="secondary">
                    {role}
                  </Badge>
                ))}
              </Row>
            </button>
          </li>
        ))}
      </ul>
      {invitations.length > 0 && (
        <>
          <h2 className="mt-8 mb-3 text-sm font-medium">Invited</h2>
          <ul aria-label="Invited" className="divide-y rounded-xl border">
            {invitations.map((invitation) => (
              <li key={invitation.id} className="flex items-center gap-3 px-4 py-2.5">
                <Row name={invitation.email}>
                  <Button variant="outline" size="sm" onClick={() => void copyLink(invitation.id)}>
                    Copy link
                  </Button>
                </Row>
              </li>
            ))}
          </ul>
        </>
      )}
      <ResponsiveDialog
        open={draft !== undefined}
        onOpenChange={(open) => {
          if (!open) setDraft(undefined);
        }}
        title="Invite someone"
        description="They get their role when they accept. The invitation lasts seven days."
      >
        {draft && <Invite draft={draft} roles={known} onDone={() => setDraft(undefined)} />}
      </ResponsiveDialog>
    </Page>
  );
}

function Row({ name, email, children }: { name: string; email?: string; children: ReactNode }) {
  return (
    <>
      <Avatar className="size-8">
        <AvatarFallback>{initialsOf(name)}</AvatarFallback>
      </Avatar>
      <span className="grid min-w-0 flex-1 text-sm">
        <span className="truncate font-medium">{name}</span>
        {email && <span className="truncate text-muted-foreground">{email}</span>}
      </span>
      {children}
    </>
  );
}

const linkTo = (invitationId: string): string => `${window.location.origin}/accept-invitation#id=${invitationId}`;

async function copyLink(invitationId: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(linkTo(invitationId));
    toast.success("Link copied", { description: "Only the person with that address can use it." });
  } catch {
    // Browsers refuse without a secure address or the person's permission.
    toast("Copy this link", { description: linkTo(invitationId) });
  }
}

function RoleSelect({ roles, chosen }: { roles: Role[]; chosen: string }) {
  const id = useId();
  return (
    <Field>
      <FieldLabel htmlFor={id}>Role</FieldLabel>
      <NativeSelect id={id} name="role" defaultValue={chosen} className="w-full">
        {roles.map((role) => (
          <NativeSelectOption key={role.name} value={role.name}>
            {role.name}
          </NativeSelectOption>
        ))}
      </NativeSelect>
    </Field>
  );
}

function Invite({ draft, roles, onDone }: { draft: Draft; roles: Role[]; onDone: () => void }) {
  const refresh = useRefreshOrganisation();
  // One key for as long as the form is open, so pressing Send twice invites once.
  const [key, setKey] = useState(() => crypto.randomUUID());
  const send = useMutation({
    mutationFn: async (input: { email: string; role?: string }) => {
      const answer = await api.call("org.invite", input, key);
      if (!answer.ok) throw new Error(answer.error.message);
      return answer.value;
    },
    onSuccess: async ({ email, invitationId }) => {
      toast.success(`${email} is invited`, {
        action: { label: "Copy link", onAction: () => void copyLink(invitationId) },
      });
      onDone();
      await refresh();
    },
  });
  return (
    <form
      className="grid gap-4"
      // A refused invitation is corrected and sent again, which is another invitation.
      onChange={() => setKey(crypto.randomUUID())}
      onSubmit={(event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        const role = textOf(form, "role");
        send.mutate({ email: textOf(form, "email"), ...(role === "" ? {} : { role }) });
      }}
    >
      <TextField name="email" label="Email" type="email" defaultValue={draft.email} required />
      <RoleSelect roles={roles} chosen={draft.role} />
      <FormError error={send.error} />
      <DialogActions>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={send.isPending} data-agent-confirm="Sends the invitation">
          Send invitation
        </Button>
      </DialogActions>
    </form>
  );
}

type DetailsProps = { member: Member; roles: Role[]; onRemoved: () => void };

function Details({ member, roles, onRemoved }: DetailsProps) {
  const refresh = useRefreshOrganisation();
  const isMe = useSession().data?.user.id === member.userId;
  const [removing, setRemoving] = useState(false);
  const save = useMutation({
    mutationFn: async ({ role, key }: { role: string; key: string }) => {
      const answer = await api.call("org.setRole", { userId: member.userId, role }, key);
      if (!answer.ok) throw new Error(answer.error.message);
    },
    onSuccess: async () => {
      toast.success("Role changed");
      await refresh();
    },
  });
  const remove = useMutation({
    mutationFn: async (key: string) => {
      const answer = await api.call("org.removeMember", { userId: member.userId }, key);
      if (!answer.ok) throw new Error(answer.error.message);
    },
    onSuccess: async () => {
      toast.success(`${member.user.name} is removed`);
      setRemoving(false);
      onRemoved();
      await refresh();
    },
  });
  const [current = USUAL_ROLE] = rolesOf(roles, member.userId);
  return (
    <div className="grid gap-6 text-sm">
      <p className="text-muted-foreground">{member.user.email}</p>
      {roles.length > 0 && (
        <form
          className="grid gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            save.mutate({ role: textOf(new FormData(event.currentTarget), "role"), key: crypto.randomUUID() });
          }}
        >
          <RoleSelect key={current} roles={roles} chosen={current} />
          <FormError error={save.error} />
          <Button
            type="submit"
            className="justify-self-start"
            disabled={save.isPending}
            data-agent-confirm={`Changes the role of ${member.user.name}`}
          >
            Change role
          </Button>
        </form>
      )}
      {roles.length > 0 && !isMe && (
        <Button variant="destructive" className="justify-self-start" onClick={() => setRemoving(true)}>
          Remove from the organisation
        </Button>
      )}
      <ResponsiveDialog
        open={removing}
        onOpenChange={setRemoving}
        title={`Remove ${member.user.name}?`}
        description="They lose their roles here at once. You can invite them again."
      >
        <FormError error={remove.error} />
        <DialogActions>
          <Button variant="outline" onClick={() => setRemoving(false)}>
            Cancel
          </Button>
          <Button
            variant="destructive"
            disabled={remove.isPending}
            data-agent-confirm={`Removes ${member.user.name} from the organisation`}
            onClick={() => remove.mutate(crypto.randomUUID())}
          >
            Remove
          </Button>
        </DialogActions>
      </ResponsiveDialog>
    </div>
  );
}
