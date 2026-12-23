import pg from "pg";
import { actions } from "./actions/index.js";
import { ADMIN_ROLE, declaredPermissions, giveRole, syncAccess } from "./core/access.js";
import { migrate } from "./db/migrate.js";
import { loadDotEnv } from "./env.js";
import { roles } from "./roles.js";

// defect:multi-tenant
/**
 * Gives a member of an organisation a role, from the command line: `grant <email> <organisation slug>
 * [role]`. The role defaults to admin. Whoever creates an organisation is its admin already, so this
 * is for one that has lost its admins.
 */
loadDotEnv();
const [email, org, roleName = ADMIN_ROLE] = process.argv.slice(2);
const databaseUrl = process.env.DATABASE_URL;
if (!email || !org || !databaseUrl) {
  console.error("usage: grant <email> <organisation slug> [role], with DATABASE_URL set");
  process.exit(1);
}
// defect:end multi-tenant
// defect:single-tenant
// /**
//  * Gives a role to someone who has signed up, from the command line: `grant <email> [role]`.
//  * The role defaults to admin. This is how the first admin is made without ADMIN_EMAIL.
//  */
// loadDotEnv();
// const [email, roleName = ADMIN_ROLE] = process.argv.slice(2);
// const databaseUrl = process.env.DATABASE_URL;
// if (!email || !databaseUrl) {
//   console.error("usage: grant <email> [role], with DATABASE_URL set");
//   process.exit(1);
// }
// defect:end single-tenant
await migrate(databaseUrl);
const pool = new pg.Pool({ connectionString: databaseUrl });
try {
  await syncAccess(pool, { permissions: declaredPermissions(Object.values(actions)), roles });
  // defect:multi-tenant
  const userId = await giveRole(pool, email, roleName, org);
  // defect:end multi-tenant
  // defect:single-tenant
  // const userId = await giveRole(pool, email, roleName);
  // defect:end single-tenant
  console.log(`${email} (${userId}) now has the ${roleName} role`);
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  await pool.end();
}
