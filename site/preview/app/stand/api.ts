import { invite, people } from "./people";
const roles = [
  { name: "admin", description: "Runs the organisation" },
  { name: "member", description: "Works on projects" },
  { name: "guest", description: "Sees what is shared" },
];
type Input = { email: string; userId: string; role: string };

const calls: Record<string, (input: Input) => unknown> = {
  "roles.list": () => ({
    roles: roles.map((role) => ({
      ...role,
      holders: people.members.filter(({ holds }) => holds === role.name).map(({ userId }) => userId),
    })),
  }),
  "org.invite": ({ email }) => ({ email, invitationId: invite(email) }),
  "org.setRole": ({ userId, role }) => {
    people.members = people.members.map((each) => (each.userId === userId ? { ...each, holds: role } : each));
    return {};
  },
  "org.removeMember": ({ userId }) => {
    people.members = people.members.filter((each) => each.userId !== userId);
    return {};
  },
};
/** In place of the typed client, for the actions that the shell's own pages call. */
export const api = {
  call: async (name: string, input: Input) => ({ ok: true, value: calls[name]?.(input) }),
};
