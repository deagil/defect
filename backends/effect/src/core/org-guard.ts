import type pg from "pg";
import { log } from "./log.js";

/**
 * A second lock between organisations, in Postgres itself. `Db` already adds the organisation to every
 * query (`tenancy.ts`). If something gets past that, such as raw SQL in a handler, these policies
 * still keep other organisations' rows out of an action.
 *
 * Each action's transaction runs as the role `dstack_org`, which row policies apply to. The rest of
 * the server runs as the database's own user, which owns the tables and is not limited: migrations,
 * sign-in, workflows and cleanup.
 *
 * Runs when the server starts, so a new table is covered on the next start.
 */

const ROLE = "dstack_org";

// Several servers, or several databases of one Postgres, may start together. Roles are shared.
const CREATE_ROLE = `
  DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${ROLE}') THEN
      CREATE ROLE ${ROLE} NOLOGIN NOBYPASSRLS;
    END IF;
  EXCEPTION WHEN duplicate_object OR unique_violation THEN NULL;
  END $$;
  DO $$ BEGIN
    IF NOT pg_has_role(current_user, '${ROLE}', 'USAGE') THEN
      EXECUTE format('GRANT ${ROLE} TO %I', current_user);
    END IF;
  END $$`;

// The role may do what the server may, apart from what the policies hold back.
const GRANTS = `
  DO $$
  DECLARE name text;
  BEGIN
    FOR name IN SELECT nspname FROM pg_namespace WHERE nspname !~ '^pg_' AND nspname <> 'information_schema' LOOP
      EXECUTE format('GRANT USAGE ON SCHEMA %I TO ${ROLE}', name);
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA %I TO ${ROLE}', name);
      EXECUTE format('GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA %I TO ${ROLE}', name);
    END LOOP;
  END $$;
  ALTER DEFAULT PRIVILEGES GRANT USAGE ON SCHEMAS TO ${ROLE};
  ALTER DEFAULT PRIVILEGES GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO ${ROLE};
  ALTER DEFAULT PRIVILEGES GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO ${ROLE}`;

// dstack's and better-auth's own tables are left out: some of their rows belong to no organisation.
const POLICIES = `
  DO $$
  DECLARE found record;
  BEGIN
    FOR found IN
      SELECT c.oid, c.relrowsecurity, format('%I.%I', n.nspname, c.relname) AS name
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'org_id' AND NOT a.attisdropped
       WHERE c.relkind IN ('r', 'p') AND n.nspname !~ '^pg_' AND n.nspname NOT IN ('information_schema', 'auth', 'dstack')
    LOOP
      IF NOT EXISTS (SELECT 1 FROM pg_policy WHERE polrelid = found.oid AND polname = '${ROLE}') THEN
        EXECUTE format(
          'CREATE POLICY ${ROLE} ON %s TO ${ROLE} USING (org_id::text = current_setting(''dstack.org_id'', true)) '
          'WITH CHECK (org_id::text = current_setting(''dstack.org_id'', true))', found.name);
      END IF;
      IF NOT found.relrowsecurity THEN
        EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', found.name);
      END IF;
    END LOOP;
  END $$`;

// Until this runs, the function made by the first migration only notes the organisation.
const ENTER_ORG = `
  CREATE OR REPLACE FUNCTION dstack.enter_org(org text) RETURNS void LANGUAGE plpgsql AS $$
  BEGIN
    PERFORM set_config('dstack.org_id', coalesce(org, ''), true);
    PERFORM set_config('role', '${ROLE}', true);
  END $$`;

const INSUFFICIENT_PRIVILEGE = "42501";

const isRefusal = (error: unknown): boolean =>
  typeof error === "object" && error !== null && "code" in error && error.code === INSUFFICIENT_PRIVILEGE;

/**
 * Sets the lock up, and says whether it is on. A database user that may not create roles leaves it
 * off, with a warning: the server is then as safe as `Db` makes it, which is how it is meant to be.
 */
export async function guardOrganisations(pool: pg.Pool): Promise<boolean> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended('dstack_org_guard', 0))");
    for (const statement of [CREATE_ROLE, GRANTS, POLICIES, ENTER_ORG]) await client.query(statement);
    await client.query("COMMIT");
    return true;
  } catch (error) {
    await client.query("ROLLBACK");
    if (!isRefusal(error)) throw error;
    log("warn", "the second lock between organisations is off, because the database user may not create roles", {
      fix: `As an administrator, run: CREATE ROLE ${ROLE} NOLOGIN; GRANT ${ROLE} TO <the user in DATABASE_URL>;`,
    });
    return false;
  } finally {
    client.release();
  }
}
