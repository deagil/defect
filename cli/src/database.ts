import { userInfo } from "node:os";
import pg from "pg";

/** The Postgres on this machine, as far as a new app is concerned. */
export type LocalPostgres =
  /** It lets us in and may make databases. `taken` says whether one with the app's name is there already. */
  | { kind: "ready"; url: string; taken: boolean }
  /** Something answers on the port, but not to any of the usual users. */
  | { kind: "locked" }
  | { kind: "none" };

const HOST = "127.0.0.1:5432";

/** The address in .env unless a better one is found. `docker compose up` in the app starts a Postgres there. */
export const composeUrl = (name: string): string => `postgres://dstack:dstack@${HOST}/${name}`;

/** Who to try: the Mac user, whom Homebrew and Postgres.app let in, and the usual users of a container. */
function usualUsers(): string[] {
  return [encodeURIComponent(userInfo().username), "postgres:postgres", "postgres", "dstack:dstack"];
}

async function withClient<T>(url: string, use: (client: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: url, connectionTimeoutMillis: 2000 });
  await client.connect();
  try {
    return await use(client);
  } finally {
    await client.end();
  }
}

/** Looks for a Postgres on this machine that can hold the app's database. Changes nothing. */
export async function findPostgres(name: string, host: string = HOST): Promise<LocalPostgres> {
  for (const user of usualUsers()) {
    const server = `postgres://${user}@${host}`;
    try {
      const found = await withClient(`${server}/postgres`, async (client) => {
        const { rows } = await client.query<{ able: boolean; taken: boolean }>(
          `SELECT (rolsuper OR (rolcreatedb AND rolcreaterole)) AS able,
                  EXISTS (SELECT 1 FROM pg_database WHERE datname = $1) AS taken
           FROM pg_roles WHERE rolname = current_user`,
          [name],
        );
        return rows[0];
      });
      if (found?.able) return { kind: "ready", url: `${server}/${name}`, taken: found.taken };
    } catch (error) {
      if (error instanceof Error && "code" in error && error.code === "ECONNREFUSED") return { kind: "none" };
      // Refused as this user. The next one may be let in.
    }
  }
  return { kind: "locked" };
}

/** Makes the database an address from `findPostgres` names. */
export async function createDatabase(url: string): Promise<void> {
  const server = new URL(url);
  const name = decodeURIComponent(server.pathname.slice(1));
  server.pathname = "/postgres";
  await withClient(server.href, (client) => client.query(`CREATE DATABASE ${client.escapeIdentifier(name)}`));
}
