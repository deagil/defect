import type { AnyTextAdapter } from "@tanstack/ai";
import { Context, type Option } from "effect";

/** The model behind the assistant. `integrations/assistant-model.ts` says which one. None until it has a key. */
export class AssistantModel extends Context.Service<AssistantModel, Option.Option<AnyTextAdapter>>()(
  "defect/AssistantModel",
) {}
