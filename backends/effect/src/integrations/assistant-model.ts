import { createModel, extendAdapter } from "@tanstack/ai";
import { createAnthropicChat } from "@tanstack/ai-anthropic";
import { Config, Effect, Layer, Option, Redacted } from "effect";
import { FetchHttpClient } from "effect/http";
import { AssistantModel } from "../core/assistant.js";

/**
 * The model behind the assistant. With `AI_GATEWAY_API_KEY`, Vercel AI Gateway passes requests on to any
 * model it has. With `ANTHROPIC_API_KEY`, they go to Anthropic. Both speak Anthropic's API, so one adapter
 * does for all. To use another provider directly, make its adapter here, for example with
 * `@tanstack/ai-openai`. Nothing else names one.
 */

/** An empty value counts as not set, as in a `.env` file with the line left blank. */
const optional = (name: string) =>
  Config.option(Config.String(name)).pipe(Config.map((found) => found.pipe(Option.filter((value) => value !== ""))));

const secret = (name: string) =>
  Config.option(Config.Redacted(name)).pipe(
    Config.map((found) => found.pipe(Option.filter((value) => Redacted.value(value) !== ""))),
  );

const settings = Config.all({
  gatewayKey: secret("AI_GATEWAY_API_KEY"),
  gatewayUrl: optional("AI_GATEWAY_BASE_URL"),
  key: secret("ANTHROPIC_API_KEY"),
  url: optional("ANTHROPIC_BASE_URL"),
  model: optional("ASSISTANT_MODEL"),
});

/** Where requests go. The gateway comes first, for an app that has both keys. */
function routeOf({ gatewayKey, gatewayUrl, key, url, model }: Config.Success<typeof settings>) {
  if (Option.isSome(gatewayKey)) {
    const baseURL = Option.getOrElse(gatewayUrl, () => "https://ai-gateway.vercel.sh");
    const name = Option.getOrElse(model, () => "anthropic/claude-opus-5.6");
    return { key: gatewayKey.value, baseURL, name, throughGateway: true };
  }
  if (Option.isNone(key)) return undefined;
  const name = Option.getOrElse(model, () => "claude-opus-5-6");
  return { key: key.value, baseURL: Option.getOrUndefined(url), name, throughGateway: false };
}
type Route = NonNullable<ReturnType<typeof routeOf>>;

const LONGEST_ANSWER = { max_tokens: 32_000 };

/** Lets a conversation go on after a deploy changed the instructions or the tools. Claude then forgets what it thought before. */
const FORGIVES_CHANGES = "thinking-binding-controls-2026-08-01";

/**
 * Set on every request to Claude here, not through TanStack AI's options: its adapter leaves out how much
 * to think for a model it does not know yet, which the newest ones are for a while.
 */
const FOR_CLAUDE = {
  ...LONGEST_ANSWER,
  output_config: { effort: "medium" },
  thinking: { type: "adaptive", block_binding: { prefix_mismatch_behavior: "drop_block" } },
  // Each step sends the whole conversation again. What was sent before costs a tenth.
  cache_control: { type: "ephemeral" },
};

/** Claude is also at other providers, which know less of the above, so Anthropic itself is asked first. */
const ANTHROPIC_FIRST = { providerOptions: { gateway: { order: ["anthropic"] } } };

function withSettings({ name, throughGateway }: Route, init: RequestInit = {}): RequestInit {
  if (typeof init.body !== "string") return init;
  const body: object = JSON.parse(init.body);
  // Other companies' models think and cache as they do by themselves.
  if (throughGateway && !name.startsWith("anthropic/")) {
    return { ...init, body: JSON.stringify({ ...body, ...LONGEST_ANSWER }) };
  }
  const headers = new Headers(init.headers);
  headers.append("anthropic-beta", FORGIVES_CHANGES);
  const route = throughGateway ? ANTHROPIC_FIRST : {};
  return { ...init, headers, body: JSON.stringify({ ...body, ...FOR_CLAUDE, ...route }) };
}

const wrong = (why: string) => Effect.die(new Error(`Wrong settings for the assistant: ${why}`));

export const AssistantModelLive = Layer.effect(
  AssistantModel,
  Effect.gen(function* () {
    const route = routeOf(yield* settings.pipe(Effect.catch((error) => wrong(error.cause.message))));
    if (!route) return Option.none();
    const { key, baseURL, name, throughGateway } = route;
    if (name.includes("/") !== throughGateway) {
      return yield* wrong(
        throughGateway
          ? `with AI_GATEWAY_API_KEY, ASSISTANT_MODEL is a name such as anthropic/claude-opus-5.6, not ${name}`
          : `with ANTHROPIC_API_KEY, ASSISTANT_MODEL is a name such as claude-opus-5-6, not ${name}`,
      );
    }
    const send = yield* FetchHttpClient.Fetch;
    // Any name will do, also one that TanStack AI has not heard of.
    const adapter = extendAdapter(createAnthropicChat, [createModel(name, ["text"])]);
    return Option.some(
      adapter(name, Redacted.value(key), {
        fetch: (input, init) => send(input, withSettings(route, init)),
        ...(baseURL === undefined ? {} : { baseURL }),
      }),
    );
  }),
);
