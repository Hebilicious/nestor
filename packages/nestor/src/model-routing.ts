import { Result, Schema } from "effect";

import type {
  JobKind,
  ModelCandidate,
  NestorInvariantError,
} from "./contracts.ts";
import {
  ModelCandidateSchema,
  NestorInvariantErrorSchema,
} from "./contracts.ts";

export interface ModelsConfig {
  readonly impl: readonly ModelCandidate[];
  readonly review: readonly ModelCandidate[];
}

export interface AssignedModels {
  readonly assignedModel: ModelCandidate;
  readonly implFamily: string;
  readonly implModel: string;
  readonly reviewFamily: string;
  readonly reviewModel: ModelCandidate;
}

export interface ModelSelectionInput {
  readonly config: ModelsConfig;
  readonly existingImplFamily: string | null;
  readonly existingImplModel: string | null;
  readonly exhaustedProviders: readonly string[];
  readonly kind: JobKind;
}

export const ModelsConfigSchema = Schema.Struct({
  impl: Schema.Array(ModelCandidateSchema),
  review: Schema.Array(ModelCandidateSchema),
});

// BOUNDARY: Decode runtime_config['models'] JSON payload before routing jobs.
const decodeModelsConfig = Schema.decodeUnknownSync(ModelsConfigSchema);

export const DEFAULT_MODELS_CONFIG: ModelsConfig = {
  impl: [
    {
      family: "anthropic",
      model: "claude-opus-5-5",
      options: { effort: "medium" },
      provider: "claudeAgent",
    },
    {
      family: "google",
      model: "gemini-4-neon",
      options: { thought_level: "high" },
      provider: "antigravity",
    },
  ],
  review: [
    {
      family: "openai",
      model: "gpt-6.2-sol",
      options: { reasoningEffort: "medium" },
      provider: "codex",
    },
    {
      family: "anthropic",
      model: "claude-sonnet-5-5",
      options: { effort: "low" },
      provider: "claudeAgent",
    },
    {
      family: "google",
      model: "gemini-4-neon",
      options: { thought_level: "low" },
      provider: "antigravity",
    },
  ],
};

export function parseModelsConfig(
  valueJson: Schema.JsonObject | null
): ModelsConfig {
  if (valueJson === null) {
    return DEFAULT_MODELS_CONFIG;
  }
  return decodeModelsConfig(valueJson);
}

function firstAvailableCandidate(
  candidates: readonly ModelCandidate[],
  exhausted: ReadonlySet<string>,
  disallowedFamily: string | null
): ModelCandidate | null {
  for (const candidate of candidates) {
    if (exhausted.has(candidate.provider)) {
      continue;
    }
    if (disallowedFamily !== null && candidate.family === disallowedFamily) {
      continue;
    }
    return candidate;
  }
  return null;
}

/**
 * Select implementation and cross-model review candidates, strictly enforcing
 * ADR 0001 decision 3 (`review_family !== impl_family`).
 */
export function selectModelsForJob(
  input: ModelSelectionInput
): Result.Result<AssignedModels, NestorInvariantError> {
  const exhausted = new Set(input.exhaustedProviders);

  if (input.kind === "review") {
    const fallbackImpl = firstAvailableCandidate(
      input.config.impl,
      exhausted,
      null
    );
    const implFamily = input.existingImplFamily ?? fallbackImpl?.family ?? null;
    const implModel = input.existingImplModel ?? fallbackImpl?.model ?? null;
    if (implFamily === null || implModel === null) {
      return Result.fail(
        NestorInvariantErrorSchema.make({
          message:
            "Cannot assign a review job without a known non-exhausted implementation model family.",
        })
      );
    }
    const reviewModel = firstAvailableCandidate(
      input.config.review,
      exhausted,
      implFamily
    );
    if (reviewModel === null || reviewModel.family === implFamily) {
      return Result.fail(
        NestorInvariantErrorSchema.make({
          message: `Refusing review assignment: no available review model has a family distinct from "${implFamily}".`,
        })
      );
    }
    return Result.succeed({
      assignedModel: reviewModel,
      implFamily,
      implModel,
      reviewFamily: reviewModel.family,
      reviewModel,
    });
  }

  const implCandidate = firstAvailableCandidate(
    input.config.impl,
    exhausted,
    null
  );
  if (implCandidate === null) {
    return Result.fail(
      NestorInvariantErrorSchema.make({
        message: "No available implementation model candidate remains.",
      })
    );
  }
  const reviewModel = firstAvailableCandidate(
    input.config.review,
    exhausted,
    implCandidate.family
  );
  if (reviewModel === null || reviewModel.family === implCandidate.family) {
    return Result.fail(
      NestorInvariantErrorSchema.make({
        message: `Refusing job assignment: no available review model has a family distinct from "${implCandidate.family}".`,
      })
    );
  }
  return Result.succeed({
    assignedModel: implCandidate,
    implFamily: implCandidate.family,
    implModel: implCandidate.model,
    reviewFamily: reviewModel.family,
    reviewModel,
  });
}
