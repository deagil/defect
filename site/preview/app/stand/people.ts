const person = (id: string, name: string, role: string) => ({
  id: `m-${id}`,
  userId: id,
  role: "member",
  holds: role,
  user: { id, name, email: `${name.split(" ")[0]?.toLowerCase()}@example.com` },
});
export const people = {
  me: { id: "ada", name: "Ada Lovelace", email: "ada@example.com" },
  members: [
    person("ada", "Ada Lovelace", "admin"),
    person("grace", "Grace Hopper", "admin"),
    person("katherine", "Katherine Johnson", "member"),
    person("alan", "Alan Turing", "member"),
    person("mary", "Mary Jackson", "guest"),
  ],
  invitations: [{ id: "i-1", email: "joan@example.com", status: "pending" }],
};
export const invite = (email: string) => {
  const id = `i-${people.invitations.length + 1}`;
  people.invitations = [...people.invitations, { id, email, status: "pending" }];
  return id;
};
