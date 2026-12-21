/**
 * The roles every copy of the app starts with. The server creates any that are missing when it starts.
 *
 * - `"all"`: a managed role. It holds every permission the actions declare, now and later, and
 *   cannot be edited. There must be one named admin: `ADMIN_EMAIL` and the grant script give it.
 * - A list or a test: the permissions the role starts with. After that, admins change it with
 *   `roles.save` like any other role, and the code no longer touches it.
 */
export type RoleSeed = {
  name: string;
  description: string;
  permissions: "all" | readonly string[] | ((permission: string) => boolean);
};

export const roles: RoleSeed[] = [
  { name: "admin", description: "Holds every permission", permissions: "all" },
  {
    name: "member",
    description: "A signed-in member. Starts with no permissions; add what your members need.",
    permissions: [],
  },
  {
    name: "auditor",
    description: "Reads everything, changes nothing",
    permissions: (permission) => permission.endsWith(".read"),
  },
];
