import { createModel, extendAdapter } from "@tanstack/ai";
import { createAnthropicChat } from "@tanstack/ai-anthropic";
import { Config, Effect, Layer, Option, Redacted } from "effect";
import { FetchHttpClient } from "effect/http";
import { AssistantModel } from "../core/assistant.js";

/**
 * The model behind the assistant: Claude, with your own key. To use another provider, make its adapter
 * here, for example with `@tanstack/ai-openai`. Nothing else names one.
 */

/** An empty value counts as not set, as in a `.env` file with the line left blank. */
const optional = (name: string) =>
  Config.option(Config.String(name)).pipe(Config.map((found) => found.pipe(Option.filter((value) => value !== ""))));

const settings = Config.all({
  key: Config.option(Config.Redacted("ANTHROPIC_API_KEY")),
  url: optional("ANTHROPIC_BASE_URL"),
  model: optional("ASSISTANT_MODEL"),
});

/** Lets a conversation go on after a deploy changed the instructions or the tools. Claude then forgets what it thought before. */
const FORGIVES_CHANGES = "thinking-binding-controls-2026-08-01";

/**
 * Set on every request here, not through TanStack AI's options: its adapter leaves out how much to think
 * for a model it does not know yet, which the newest ones are for a while.
 */
const SETTINGS = {
  max_tokens: 32_000,
  output_config: { effort: "medium" },
  thinking: { type: "adaptive", block_binding: { prefix_mismatch_behavior: "drop_block" } },
  // Each step sends the whole conversation again. What was sent before costs a tenth.
  cache_control: { type: "ephemeral" },
};

function withSettings(init: RequestInit = {}): RequestInit {
  if (typeof init.body !== "string") return init;
  const headers = new Headers(init.headers);
  headers.append("anthropic-beta", FORGIVES_CHANGES);
  return { ...init, headers, body: JSON.stringify({ ...JSON.parse(init.body), ...SETTINGS }) };
}

export const AssistantModelLive = Layer.effect(
  AssistantModel,
  Effect.gen(function* () {
    const { key, url, model } = yield* settings.pipe(
      Effect.catch((error) => Effect.die(new Error(`Wrong settings for the assistant: ${error.cause.message}`))),
    );
    if (Option.isNone(key) || Redacted.value(key.value) === "") return Option.none();
    const send = yield* FetchHttpClient.Fetch;
    const name = Option.getOrElse(model, () => "claude-opus-5-6");
    // Any name will do, also one that TanStack AI has not heard of.
    const claude = extendAdapter(createAnthropicChat, [createModel(name, ["text"])]);
    return Option.some(
      claude(name, Redacted.value(key.value), {
        fetch: (input, init) => send(input, withSettings(init)),
        ...(Option.isSome(url) ? { baseURL: url.value } : {}),
      }),
    );
  }),
);
