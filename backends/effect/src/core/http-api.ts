import { Effect, Layer, Schema } from "effect";
import type * as HttpServerError from "effect/http/HttpServerError";
import type * as HttpServerRequest from "effect/http/HttpServerRequest";
import type * as HttpServerResponse from "effect/http/HttpServerResponse";
import { HttpApi, HttpApiBuilder, HttpApiEndpoint, HttpApiGroup, HttpApiMiddleware } from "effect/http-api";
import type { ActionDef } from "./action.js";
import { ownErrors } from "./failures.js";
import { errorStatus } from "./result.js";
import { inUrl, parseRoute } from "./route.js";

/** Everything but sign-in, webhooks and MCP is under this path. */
export const API_PREFIX = "/api/v1";

const failure = (code: Schema.Constraint, status: number, details?: Schema.Constraint) =>
  Schema.Struct({
    error: Schema.Struct({ code, message: Schema.String, ...(details ? { details } : {}) }),
  }).annotate({ httpApiStatus: status });

/** The ways any action can fail, one schema for each status. */
const common = [...new Set(Object.values(errorStatus))].map((status) =>
  failure(
    Schema.Literals(Object.entries(errorStatus).flatMap(([code, each]) => (each === status ? [code] : []))),
    status,
    status === errorStatus.rate_limited ? Schema.Struct({ retryAfter: Schema.Int }) : undefined,
  ),
);

/** Says in the usual shape what was wrong with a URL or a header. The body is read by the surface. */
class BadRequest extends HttpApiMiddleware.Service<BadRequest>()("dstack/BadRequest", {
  error: failure(Schema.Literals(["invalid_input", "idempotency_required"]), 400),
}) {}

const BadRequestLive = HttpApiMiddleware.layerSchemaErrorTransform(BadRequest, (error) => {
  const code = error.kind === "Headers" ? ("idempotency_required" as const) : ("invalid_input" as const);
  const message = code === "invalid_input" ? error.cause.message : "Writes require an Idempotency-Key header";
  return Effect.fail({ error: { code, message } });
});

/** `invoices.approve` is the endpoint `approve` in the group `invoices`. */
function split(name: string): { group: string; id: string } {
  const [group = "", ...rest] = name.split(".");
  return { group, id: rest.join(".") };
}

type Endpoint = HttpApiEndpoint.Constraint;

function toEndpoint(action: ActionDef) {
  const { method, path, params } = parseRoute(action.http);
  const { fields } = action.input;
  const pick = (wanted: (key: string) => boolean) => {
    const picked = Object.entries(fields).filter(([key]) => wanted(key));
    return picked.length > 0 ? Object.fromEntries(picked) : undefined;
  };
  const rest = pick((key) => !params.includes(key));
  const options = {
    params: pick((key) => params.includes(key)),
    query: inUrl(method) ? rest : undefined,
    payload: !inUrl(method) && rest ? Schema.Struct(rest) : undefined,
    headers: action.kind === "write" ? { "idempotency-key": Schema.NonEmptyString } : undefined,
    success: action.output,
    error: [
      ...common,
      ...ownErrors(action.errors).map((own) => failure(Schema.Literal(own.code), own.status, own.details ?? undefined)),
    ],
  };
  // The path and its fields are only known here, at runtime. `checkRoute` has compared them.
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  const make = HttpApiEndpoint.make(method) as unknown as (id: string, path: string, options: unknown) => Endpoint;
  return make(split(action.name).id, path, options);
}

/** One group of endpoints for each word before the dot, each with its actions. */
export function toHttpApi(actions: readonly ActionDef[]) {
  const groups = [...Map.groupBy(actions, (action) => split(action.name).group)].map(([name, list]) => {
    const [first, ...rest] = list.map(toEndpoint);
    if (!first) throw new Error(`${name} has no actions`);
    const group = HttpApiGroup.make(name)
      .add(first, ...rest)
      .prefix(API_PREFIX)
      .middleware(BadRequest);
    return { name, actions: list, group };
  });
  const [first, ...rest] = groups.map(({ group }) => group);
  if (!first) throw new Error("the app has no actions");
  // An input the action does not have, such as a misspelt filter, is refused.
  const api = HttpApi.make("api")
    .add(first, ...rest)
    .annotate(HttpApi.ParseOptions, { onExcessProperty: "error" })
    .annotate(HttpApi.HeadersParseOptions, {});
  return { api, groups };
}

/** One request: the path and the query as `HttpApi` decoded them, and the body still to be read. */
export type Call = { params?: object; query?: object; request: HttpServerRequest.HttpServerRequest };

type Handlers<R> = {
  handleRaw: (
    id: string,
    handler: (call: Call) => Effect.Effect<HttpServerResponse.HttpServerResponse, HttpServerError.HttpServerError, R>,
  ) => Handlers<R>;
};

/** Every action's route. `answer` runs the action, and decides what goes back. */
export function actionRoutes<R>(
  actions: readonly ActionDef[],
  answer: (
    action: ActionDef,
    call: Call,
  ) => Effect.Effect<HttpServerResponse.HttpServerResponse, HttpServerError.HttpServerError, R>,
) {
  const { api, groups } = toHttpApi(actions);
  // `HttpApiBuilder.group` types each handler from its endpoint. Here the endpoints come from a list,
  // so every handler has the one type above. `tests/integration/http-api.test.ts` compares the result
  // with endpoints written by hand.
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  const handle = HttpApiBuilder.group as unknown as (
    from: typeof api,
    name: string,
    build: (handlers: Handlers<R>) => Handlers<R>,
  ) => Layer.Layer<never, never, R>;
  const handlers = groups.map(({ name, actions: list }) =>
    handle(api, name, (start) => {
      let all = start;
      for (const action of list) all = all.handleRaw(split(action.name).id, (call) => answer(action, call));
      return all;
    }),
  );
  type Left = Exclude<
    Layer.Services<ReturnType<typeof HttpApiBuilder.layer>>,
    HttpApiGroup.ToService<string, HttpApiGroup.Constraint>
  >;
  // Each group's handlers are provided here, so what is left is the router and the platform.
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  return HttpApiBuilder.layer(api).pipe(
    Layer.provide(Layer.mergeAll(Layer.empty, ...handlers)),
    Layer.provide(BadRequestLive),
  ) as Layer.Layer<never, never, Left | R>;
}

/** Names inputs the action does not have, for callers that send a JSON object. */
export function unknownInputs(action: ActionDef, input: unknown): string | null {
  if (typeof input !== "object" || input === null) return null;
  const unknown = Object.keys(input).filter((key) => !Object.hasOwn(action.input.fields, key));
  return unknown.length > 0 ? `${action.name} has no input named ${unknown.join(", ")}` : null;
}
