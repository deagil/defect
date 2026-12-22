/** Where an action lives over HTTP, under `/api/v1`: `"PATCH /companies/:companyId"`. */
export type Route = `${"GET" | "POST" | "PUT" | "PATCH" | "DELETE"} /${string}`;

/** The names after ":" in a route. */
export type PathParams<R extends string> = R extends `${string}:${infer Rest}`
  ? Rest extends `${infer Name}/${infer After}`
    ? Name | PathParams<After>
    : Rest
  : never;

export type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
const METHODS: readonly string[] = ["GET", "POST", "PUT", "PATCH", "DELETE"] satisfies Method[];
const isMethod = (text: string): text is Method => METHODS.includes(text);

const PATH = /^\/[a-z0-9-]+(\/(:[a-zA-Z][a-zA-Z0-9]*|[a-z0-9-]+))*$/;

export function parseRoute(route: string): { method: Method; path: `/${string}`; params: string[] } {
  const [method = "", path = "", ...rest] = route.split(" ");
  if (!isMethod(method) || rest.length > 0 || !PATH.test(path)) {
    throw new Error(`"${route}" is not a route such as "PATCH /companies/:companyId"`);
  }
  const params = path.split("/").flatMap((part) => (part.startsWith(":") ? [part.slice(1)] : []));
  return { method, path: `/${path.slice(1)}`, params };
}

/** These send every input in the URL. */
export const inUrl = (method: Method): boolean => method === "GET" || method === "DELETE";

type Described = { name: string; http: string; kind: string; redact: readonly string[]; fields: readonly string[] };

/** What the types cannot see, checked when the action is defined. */
export function checkRoute({ name, http, kind, redact, fields }: Described): void {
  const { method, params } = parseRoute(http);
  if ((kind === "read") !== (method === "GET")) throw new Error(`${name}: a read is a GET, and a write is not`);
  const missing = params.filter((param) => !fields.includes(param));
  if (missing.length > 0) throw new Error(`${name}: ${missing.join(", ")} is in the route but not in the input`);
  // URLs end up in browser histories and in the logs of every proxy on the way.
  const exposed = redact.filter((field) => fields.includes(field) && (inUrl(method) || params.includes(field)));
  if (exposed.length > 0)
    throw new Error(`${name}: ${exposed.join(", ")} is in \`redact\`, so it cannot be in the URL`);
}

/** Two actions at one address, whatever their parameters are called. */
export function checkRoutes(actions: Iterable<{ name: string; http: string }>): void {
  const taken = new Map<string, string>();
  for (const { name, http } of actions) {
    const address = http.replaceAll(/:[^/]+/g, ":");
    const other = taken.get(address);
    if (other) throw new Error(`${other} and ${name} share the route ${http}`);
    taken.set(address, name);
  }
}
