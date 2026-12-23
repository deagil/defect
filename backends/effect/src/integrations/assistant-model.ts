import { AnthropicClient, AnthropicLanguageModel } from "@effect/ai-anthropic";
import { Config, Effect, Layer, Option } from "effect";
import { HttpClient, HttpClientRequest } from "effect/http";
import { AssistantModel } from "../core/assistant.js";

/**
 * The model behind the assistant: Claude, with your own key. To use another provider, make its
 * `LanguageModel` here, for example with `@effect/ai-openai`. Nothing else names one.
 */

/** An empty value counts as not set, as in a `.env` file with the line left blank. */
const optional = (name: string) =>
  Config.option(Config.String(name)).pipe(Config.map((found) => found.pipe(Option.filter((value) => value !== ""))));

const settings = Config.all({
  key: optional("ANTHROPIC_API_KEY"),
  url: optional("ANTHROPIC_BASE_URL"),
  model: optional("ASSISTANT_MODEL"),
});

/** Lets a conversation go on after a deploy changed the instructions or the tools. Claude then forgets what it thought before. */
const FORGIVES_CHANGES = "thinking-binding-controls-2026-08-01";

const addBeta = (request: HttpClientRequest.HttpClientRequest) =>
  HttpClientRequest.setHeader(
    request,
    "anthropic-beta",
    [request.headers["anthropic-beta"], FORGIVES_CHANGES].filter(Boolean).join(","),
  );

export const AssistantModelLive = Layer.effect(
  AssistantModel,
  Effect.gen(function* () {
    const { key, url, model } = yield* settings.pipe(
      Effect.catch((error) => Effect.die(new Error(`Wrong settings for the assistant: ${error.cause.message}`))),
    );
    if (Option.isNone(key)) return Option.none();
    const client = AnthropicClient.layerConfig({
      apiKey: Config.Redacted("ANTHROPIC_API_KEY"),
      ...(Option.isSome(url) ? { apiUrl: Config.succeed(url.value) } : {}),
      transformClient: HttpClient.mapRequest(addBeta),
    });
    const made = AnthropicLanguageModel.make({
      model: Option.getOrElse(model, () => "claude-opus-5-6"),
      config: {
        max_tokens: 32_000,
        output_config: { effort: "medium" },
        thinking: { type: "adaptive", block_binding: { prefix_mismatch_behavior: "drop_block" } },
        // Each step sends the whole conversation again. What was sent before costs a tenth.
        cache_control: { type: "ephemeral" },
      },
    });
    return Option.some(yield* made.pipe(Effect.provide(client), Effect.orDie));
  }),
);
