import { people } from "./people";
const answer = async (data: unknown) => ({ data, error: null });
const notHere = async () => ({ data: null, error: { message: "This preview has no server", statusText: "" } });
/** In place of better-auth's client: someone is always signed in, and nothing is kept. */
export const authClient = {
  getSession: () => answer({ user: { ...people.me }, session: { id: "preview" } }),
  updateUser: ({ name }: { name: string }) => {
    people.me = { ...people.me, name };
    return answer({});
  },
  signOut: notHere,
  changePassword: notHere,
  organization: {
    getFullOrganization: () =>
      answer({ id: "acme", name: "Acme", members: [...people.members], invitations: people.invitations }),
    list: () => answer([]),
  },
};
