import {
  ASSISTANT_DEFAULT_OPTIONS,
  assistantEffortSchema,
  assistantModelSchema,
  type AssistantModel,
  type AssistantOptions,
} from "@veolms/contracts";

import { config } from "../../../config.ts";

/** The models this server offers, in the order of ASSISTANT_MODELS. */
export function allowedModels(): AssistantModel[] {
  const allowed = new Set(config.ASSISTANT_MODELS);
  const models = assistantModelSchema.options.filter((id) => allowed.has(id));
  return models.length > 0 ? models : [ASSISTANT_DEFAULT_OPTIONS.model];
}

/**
 * The model and effort a person's requests use: what they chose, or the
 * defaults (Opus, medium). A model the server no longer offers falls back.
 */
export function optionsOf(
  conversation: { model: string | null; effort: string | null } | undefined,
): AssistantOptions {
  const models = allowedModels();
  const model = assistantModelSchema.safeParse(conversation?.model);
  const effort = assistantEffortSchema.safeParse(conversation?.effort);
  const fallback = models.includes(ASSISTANT_DEFAULT_OPTIONS.model)
    ? ASSISTANT_DEFAULT_OPTIONS.model
    : models[0]!;
  return {
    model: model.success && models.includes(model.data) ? model.data : fallback,
    effort: effort.success ? effort.data : ASSISTANT_DEFAULT_OPTIONS.effort,
  };
}
