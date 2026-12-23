import { Context, type Option } from "effect";
import type { LanguageModel } from "effect/ai";

/** The model behind the assistant. `integrations/assistant-model.ts` says which one. None until it has a key. */
export class AssistantModel extends Context.Service<AssistantModel, Option.Option<LanguageModel.LanguageModel>>()(
  "defect/AssistantModel",
) {}
