import { Context, Effect, Schema } from "effect";
import type { Layer } from "effect";

import type {
  AutomergeMode,
  NestorUpstreamError,
  NestorValidationError,
} from "./contracts.ts";
import {
  AutomergeModeSchema,
  NestorValidationErrorSchema,
} from "./contracts.ts";

export const PrRiskSchema = Schema.Literals(["low", "medium", "high"]);
export type PrRisk = typeof PrRiskSchema.Type;

export const PrCategorySchema = Schema.Literals([
  "renovate",
  "release",
  "bugfix",
  "feature",
  "docs",
  "tooling",
  "refactor",
  "security",
]);
export type PrCategory = typeof PrCategorySchema.Type;

export const AutomergeDecisionSchema = Schema.Literals([
  "automerge",
  "needs_review",
  "block",
]);
export type AutomergeDecision = typeof AutomergeDecisionSchema.Type;

export const ClassifierProviderSchema = Schema.Literals([
  "clef-flash",
  "clef",
  "jev",
]);
export type ClassifierProvider = typeof ClassifierProviderSchema.Type;

export const ProbabilitySchema = Schema.Number.pipe(
  Schema.check(Schema.isBetween({ maximum: 1, minimum: 0 }))
);

export const PrAutomergeClassificationSchema = Schema.Struct({
  breakingChange: Schema.Boolean,
  category: PrCategorySchema,
  confidence: ProbabilitySchema,
  decision: AutomergeDecisionSchema,
  docsImpact: Schema.Boolean,
  hasRedFlags: Schema.Boolean,
  modelUsed: Schema.String,
  provider: ClassifierProviderSchema,
  risk: PrRiskSchema,
});
export type PrAutomergeClassification =
  typeof PrAutomergeClassificationSchema.Type;

export const IssueTriageKindSchema = Schema.Literals([
  "issue",
  "tooling",
  "skills",
  "readme",
  "docs",
]);
export type IssueTriageKind = typeof IssueTriageKindSchema.Type;

export const IssuePrioritySchema = Schema.Literals(["high", "medium", "low"]);
export type IssuePriority = typeof IssuePrioritySchema.Type;

export const IssueTriageClassificationSchema = Schema.Struct({
  actionable: Schema.Boolean,
  confidence: ProbabilitySchema,
  kind: IssueTriageKindSchema,
  modelUsed: Schema.String,
  needsHumanConfirmation: Schema.Boolean,
  priority: IssuePrioritySchema,
  provider: ClassifierProviderSchema,
});
export type IssueTriageClassification =
  typeof IssueTriageClassificationSchema.Type;

export const DocsImpactClassificationSchema = Schema.Struct({
  affectedArea: Schema.NullOr(Schema.String),
  confidence: ProbabilitySchema,
  docsImpact: Schema.Boolean,
  modelUsed: Schema.String,
  provider: ClassifierProviderSchema,
});
export type DocsImpactClassification =
  typeof DocsImpactClassificationSchema.Type;

export const AutomergeConfigSchema = Schema.Struct({
  maxLoc: Schema.Int.pipe(Schema.check(Schema.isGreaterThanOrEqualTo(1))),
  minConfidence: ProbabilitySchema,
  mode: AutomergeModeSchema,
});
export type AutomergeConfig = typeof AutomergeConfigSchema.Type;

export const ClassifierBackendSchema = Schema.Literals(["clef", "jev"]);
export type ClassifierBackend = typeof ClassifierBackendSchema.Type;

export const ClassifierConfigSchema = Schema.Struct({
  backend: ClassifierBackendSchema,
  escalateBelowConfidence: ProbabilitySchema,
  flashModel: Schema.String,
  fullModel: Schema.String,
  jevModel: Schema.String,
});
export type ClassifierConfig = typeof ClassifierConfigSchema.Type;

export const DEFAULT_AUTOMERGE_CONFIG: AutomergeConfig = {
  maxLoc: 400,
  minConfidence: 0.85,
  mode: "shadow",
};

export const DEFAULT_CLASSIFIER_CONFIG: ClassifierConfig = {
  backend: "clef",
  escalateBelowConfidence: 0.82,
  flashModel: "@cf/cloudflare/clef-2",
  fullModel: "@cf/cloudflare/clef-2",
  jevModel: "jev-1.14",
};

// BOUNDARY: Decode runtime_config['automerge'] JSON via Effect Schema.
const decodeAutomergeConfigSync = Schema.decodeUnknownSync(
  AutomergeConfigSchema
);
// BOUNDARY: Decode runtime_config['classifier'] JSON via Effect Schema.
const decodeClassifierConfigSync = Schema.decodeUnknownSync(
  ClassifierConfigSchema
);

export function parseAutomergeConfig(
  valueJson: Schema.JsonObject | null
): AutomergeConfig {
  if (valueJson === null) {
    return DEFAULT_AUTOMERGE_CONFIG;
  }
  return decodeAutomergeConfigSync(valueJson);
}

export function parseClassifierConfig(
  valueJson: Schema.JsonObject | null
): ClassifierConfig {
  if (valueJson === null) {
    return DEFAULT_CLASSIFIER_CONFIG;
  }
  return decodeClassifierConfigSync(valueJson);
}

export interface PrClassificationInput {
  readonly author: string;
  readonly body: string;
  readonly changedFiles: readonly string[];
  readonly checksPassed?: boolean;
  readonly crossModelReviewApproved?: boolean;
  readonly diffLines: number;
  readonly diffSummary: string;
  readonly diff?: string;
  readonly isExternalContributor: boolean;
  readonly isRenovate: boolean;
  readonly labels: readonly string[];
  readonly mergeable?: boolean;
  readonly number: number;
  readonly repo: string;
  readonly title: string;
}

export interface IssueTriageInput {
  readonly author: string;
  readonly body: string;
  readonly isExternalAuthor: boolean;
  readonly labels: readonly string[];
  readonly number: number;
  readonly repo: string;
  readonly title: string;
}

export interface DocsImpactInput {
  readonly changedFiles: readonly string[];
  readonly commitMessage: string;
  readonly mergedPrNumber: number;
  readonly prTitle: string;
  readonly repo: string;
}

/** System One zero-output classification service backed by Cloudflare Clef or Jev. */
export class DecisionClassifier extends Context.Service<
  DecisionClassifier,
  {
    readonly classifyDocsImpact: (
      input: DocsImpactInput
    ) => Effect.Effect<
      DocsImpactClassification,
      NestorUpstreamError | NestorValidationError
    >;
    readonly classifyPr: (
      input: PrClassificationInput
    ) => Effect.Effect<
      PrAutomergeClassification,
      NestorUpstreamError | NestorValidationError
    >;
    readonly triageIssue: (
      input: IssueTriageInput
    ) => Effect.Effect<
      IssueTriageClassification,
      NestorUpstreamError | NestorValidationError
    >;
  }
>()("nestor/DecisionClassifier") {}

export interface AutomergeGateOutcome {
  readonly mode: AutomergeMode;
  readonly shadowDecision: AutomergeDecision;
  readonly shouldEnableAutoMerge: boolean;
}

export interface EvaluateAutomergeGateOptions {
  readonly diffLines?: number;
}

/**
 * Evaluate shadow vs live gating for a classified PR, enforcing `maxLoc`, red flags,
 * breaking changes, risk, and calibrated confidence thresholds.
 * In `shadow` mode, logs the candidate decision while strictly returning `shouldEnableAutoMerge: false`.
 */
export function evaluateAutomergeGate(
  classification: PrAutomergeClassification,
  config: AutomergeConfig,
  options: EvaluateAutomergeGateOptions = {}
): AutomergeGateOutcome {
  const exceedsLocLimit =
    options.diffLines !== undefined && options.diffLines > config.maxLoc;

  let shadowDecision: AutomergeDecision = "needs_review";
  if (
    classification.hasRedFlags ||
    classification.breakingChange ||
    classification.risk === "high" ||
    classification.decision === "block"
  ) {
    shadowDecision = "block";
  } else if (
    !exceedsLocLimit &&
    classification.decision === "automerge" &&
    classification.confidence >= config.minConfidence
  ) {
    shadowDecision = "automerge";
  }

  return {
    mode: config.mode,
    shadowDecision,
    shouldEnableAutoMerge:
      config.mode === "live" && shadowDecision === "automerge",
  };
}

export function toClassifierJson(
  classification: PrAutomergeClassification,
  gate: AutomergeGateOutcome
): Schema.JsonObject {
  return {
    breakingChange: classification.breakingChange,
    category: classification.category,
    confidence: classification.confidence,
    decision: classification.decision,
    docsImpact: classification.docsImpact,
    gateMode: gate.mode,
    hasRedFlags: classification.hasRedFlags,
    modelUsed: classification.modelUsed,
    provider: classification.provider,
    risk: classification.risk,
    shadowDecision: gate.shadowDecision,
    shouldEnableAutoMerge: gate.shouldEnableAutoMerge,
  };
}

// BOUNDARY: Validate untrusted PR classification JSON via Effect Schema.
export function decodePrClassificationEffect(
  raw: unknown
): Effect.Effect<PrAutomergeClassification, NestorValidationError> {
  return Schema.decodeUnknownEffect(PrAutomergeClassificationSchema)(raw).pipe(
    Effect.mapError((cause) =>
      NestorValidationErrorSchema.make({
        message: `Invalid PR classification payload: ${String(cause)}`,
      })
    )
  );
}

// BOUNDARY: Validate untrusted issue triage JSON via Effect Schema.
export function decodeIssueTriageEffect(
  raw: unknown
): Effect.Effect<IssueTriageClassification, NestorValidationError> {
  return Schema.decodeUnknownEffect(IssueTriageClassificationSchema)(raw).pipe(
    Effect.mapError((cause) =>
      NestorValidationErrorSchema.make({
        message: `Invalid issue triage classification payload: ${String(cause)}`,
      })
    )
  );
}

// BOUNDARY: Validate untrusted docs impact JSON via Effect Schema.
export function decodeDocsImpactEffect(
  raw: unknown
): Effect.Effect<DocsImpactClassification, NestorValidationError> {
  return Schema.decodeUnknownEffect(DocsImpactClassificationSchema)(raw).pipe(
    Effect.mapError((cause) =>
      NestorValidationErrorSchema.make({
        message: `Invalid docs impact classification payload: ${String(cause)}`,
      })
    )
  );
}

/** Route dynamically between configured backends while preserving a single Effect service. */
export function selectableClassifierLayer(params: {
  readonly clef: Layer.Layer<DecisionClassifier>;
  readonly config: ClassifierConfig;
  readonly jev: Layer.Layer<DecisionClassifier>;
}): Layer.Layer<DecisionClassifier> {
  return params.config.backend === "jev" ? params.jev : params.clef;
}
