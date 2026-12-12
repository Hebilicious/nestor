import { Context, Effect, Layer, Predicate, Result, Schema } from "effect";

import {
  DOCS_IMPACT_QUESTIONS,
  ISSUE_TRIAGE_QUESTIONS,
  PR_CLASSIFICATION_QUESTIONS,
  buildDocsState,
  buildIssueState,
  buildPrState,
} from "./classifier-questions.ts";
import type { ClefQuestion } from "./classifier-questions.ts";
import type {
  ClassifierConfig,
  ClassifierProvider,
  DocsImpactClassification,
  IssueTriageClassification,
  IssueTriageInput,
  PrAutomergeClassification,
  PrClassificationInput,
} from "./classifier.ts";
import {
  DEFAULT_CLASSIFIER_CONFIG,
  GEMINI_DECISION_MODEL,
  DecisionClassifier,
  decodeDocsImpactEffect,
  decodeIssueTriageEffect,
  decodePrClassificationEffect,
} from "./classifier.ts";
import type {
  NestorUpstreamError,
  NestorValidationError,
} from "./contracts.ts";
import { NestorValidationErrorSchema } from "./contracts.ts";

export {
  DOCS_IMPACT_QUESTIONS,
  ISSUE_TRIAGE_QUESTIONS,
  PR_CLASSIFICATION_QUESTIONS,
} from "./classifier-questions.ts";
export type { ClefQuestion } from "./classifier-questions.ts";

export const ClefChoiceProbSchema = Schema.Struct({
  label: Schema.String,
  probability: Schema.Number,
});

export const ClefAnswerSchema = Schema.Struct({
  answer: Schema.optionalKey(
    Schema.Union([Schema.Boolean, Schema.String, Schema.Number])
  ),
  choices: Schema.optionalKey(Schema.Array(ClefChoiceProbSchema)),
  id: Schema.String,
  probability: Schema.optionalKey(Schema.Number),
});
export type ClefAnswer = typeof ClefAnswerSchema.Type;

export const ClefRunResponseSchema = Schema.Struct({
  answers: Schema.Array(ClefAnswerSchema),
  model: Schema.optionalKey(Schema.String),
});
export type ClefRunResponse = typeof ClefRunResponseSchema.Type;

export interface ClefRunInput {
  readonly model: string;
  readonly questions: readonly ClefQuestion[];
  readonly state: Schema.JsonObject;
}

/** Cloudflare Workers AI runtime adapter (`env.AI.run`) kept behind an Effect service. */
export class WorkersAiRunner extends Context.Service<
  WorkersAiRunner,
  {
    readonly runClef: (
      input: ClefRunInput
    ) => Effect.Effect<ClefRunResponse, NestorUpstreamError>;
  }
>()("nestor/WorkersAiRunner") {}

function resolveClefProvider(model: string): ClassifierProvider {
  return model.includes("flash") ? "clef-flash" : "clef";
}

function clampProbability(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.min(1, Math.max(0, value));
}

function validationError(message: string): NestorValidationError {
  return NestorValidationErrorSchema.make({ message });
}

function findAnswer(
  answers: readonly ClefAnswer[],
  id: string
): ClefAnswer | null {
  return answers.find((entry) => entry.id === id) ?? null;
}

// Fail closed: boolean classifications never silently default to false when absent or non-boolean.
function requireBooleanAnswer(
  answers: readonly ClefAnswer[],
  id: string
): Result.Result<boolean, NestorValidationError> {
  const entry = findAnswer(answers, id);
  if (entry === null) {
    return Result.fail(
      validationError(`Missing required boolean answer "${id}" from Clef.`)
    );
  }
  if (!Predicate.isBoolean(entry.answer)) {
    return Result.fail(
      validationError(
        `Clef boolean answer "${id}" must be a strict boolean, received ${String(entry.answer)}.`
      )
    );
  }
  return Result.succeed(entry.answer);
}

function requireChoiceAnswer(
  answers: readonly ClefAnswer[],
  id: string
): Result.Result<string, NestorValidationError> {
  const entry = findAnswer(answers, id);
  if (entry === null) {
    return Result.fail(
      validationError(`Missing required choice answer "${id}" from Clef.`)
    );
  }
  if (Predicate.isString(entry.answer)) {
    return Result.succeed(entry.answer);
  }
  const { choices } = entry;
  if (choices !== undefined && choices.length > 0) {
    const [topChoice] = choices.toSorted(
      (left, right) => right.probability - left.probability
    );
    if (topChoice !== undefined) {
      return Result.succeed(topChoice.label);
    }
  }
  return Result.fail(
    validationError(`Clef choice answer "${id}" returned no valid selection.`)
  );
}

function selectedLabelProbability(
  entry: ClefAnswer | null,
  selectedLabel?: string
): number | null {
  if (entry === null) {
    return null;
  }
  if (selectedLabel !== undefined && entry.choices !== undefined) {
    const matched = entry.choices.find(
      (choice) => choice.label === selectedLabel
    );
    if (matched !== undefined) {
      return clampProbability(matched.probability);
    }
  }
  if (entry.probability !== undefined) {
    return clampProbability(entry.probability);
  }
  if (Predicate.isNumber(entry.answer)) {
    return clampProbability(entry.answer);
  }
  return null;
}

function resolveConfidenceScore(
  answers: readonly ClefAnswer[],
  selectedDecision?: string
): Result.Result<number, NestorValidationError> {
  const explicit = selectedLabelProbability(findAnswer(answers, "confidence"));
  if (explicit !== null) {
    return Result.succeed(explicit);
  }
  if (selectedDecision !== undefined) {
    const decisionProb = selectedLabelProbability(
      findAnswer(answers, "decision"),
      selectedDecision
    );
    if (decisionProb !== null) {
      return Result.succeed(decisionProb);
    }
  }
  return Result.fail(
    validationError("Clef response omitted calibrated confidence score.")
  );
}

// BOUNDARY: Validate Clef Workers AI response shape via Effect Schema.
function decodeClefResponseEffect(
  raw: unknown
): Effect.Effect<ClefRunResponse, NestorValidationError> {
  return Schema.decodeUnknownEffect(ClefRunResponseSchema)(raw).pipe(
    Effect.mapError((cause) =>
      validationError(
        `Invalid Workers AI Clef response payload: ${String(cause)}`
      )
    )
  );
}

function interpretPrResponse(
  response: ClefRunResponse,
  modelUsed: string
): Effect.Effect<PrAutomergeClassification, NestorValidationError> {
  const { answers } = response;
  const risk = requireChoiceAnswer(answers, "risk");
  const category = requireChoiceAnswer(answers, "category");
  const breakingChange = requireBooleanAnswer(answers, "breakingChange");
  const docsImpact = requireBooleanAnswer(answers, "docsImpact");
  const hasRedFlags = requireBooleanAnswer(answers, "hasRedFlags");
  const decision = requireChoiceAnswer(answers, "decision");

  if (Result.isFailure(risk)) {
    return Effect.fail(risk.failure);
  }
  if (Result.isFailure(category)) {
    return Effect.fail(category.failure);
  }
  if (Result.isFailure(breakingChange)) {
    return Effect.fail(breakingChange.failure);
  }
  if (Result.isFailure(docsImpact)) {
    return Effect.fail(docsImpact.failure);
  }
  if (Result.isFailure(hasRedFlags)) {
    return Effect.fail(hasRedFlags.failure);
  }
  if (Result.isFailure(decision)) {
    return Effect.fail(decision.failure);
  }

  const confidence = resolveConfidenceScore(answers, decision.success);
  if (Result.isFailure(confidence)) {
    return Effect.fail(confidence.failure);
  }

  return decodePrClassificationEffect({
    breakingChange: breakingChange.success,
    category: category.success,
    confidence: confidence.success,
    decision: decision.success,
    docsImpact: docsImpact.success,
    hasRedFlags: hasRedFlags.success,
    modelUsed: response.model ?? modelUsed,
    provider:
      response.model === GEMINI_DECISION_MODEL
        ? "gemini-decision"
        : resolveClefProvider(modelUsed),
    risk: risk.success,
  });
}

function interpretIssueResponse(
  response: ClefRunResponse,
  input: IssueTriageInput,
  modelUsed: string
): Effect.Effect<IssueTriageClassification, NestorValidationError> {
  const { answers } = response;
  const actionable = requireBooleanAnswer(answers, "actionable");
  const kind = requireChoiceAnswer(answers, "kind");
  const priority = requireChoiceAnswer(answers, "priority");
  const confidence = resolveConfidenceScore(answers);

  if (Result.isFailure(actionable)) {
    return Effect.fail(actionable.failure);
  }
  if (Result.isFailure(kind)) {
    return Effect.fail(kind.failure);
  }
  if (Result.isFailure(priority)) {
    return Effect.fail(priority.failure);
  }
  if (Result.isFailure(confidence)) {
    return Effect.fail(confidence.failure);
  }

  return decodeIssueTriageEffect({
    actionable: actionable.success,
    confidence: confidence.success,
    kind: kind.success,
    modelUsed,
    needsHumanConfirmation: input.isExternalAuthor || confidence.success < 0.75,
    priority: priority.success,
    provider: resolveClefProvider(modelUsed),
  });
}

function interpretDocsResponse(
  response: ClefRunResponse,
  modelUsed: string
): Effect.Effect<DocsImpactClassification, NestorValidationError> {
  const { answers } = response;
  const docsImpact = requireBooleanAnswer(answers, "docsImpact");
  const area = requireChoiceAnswer(answers, "affectedArea");
  const confidence = resolveConfidenceScore(answers);

  if (Result.isFailure(docsImpact)) {
    return Effect.fail(docsImpact.failure);
  }
  if (Result.isFailure(area)) {
    return Effect.fail(area.failure);
  }
  if (Result.isFailure(confidence)) {
    return Effect.fail(confidence.failure);
  }

  return decodeDocsImpactEffect({
    affectedArea: area.success === "none" ? null : area.success,
    confidence: confidence.success,
    docsImpact: docsImpact.success,
    modelUsed,
    provider: resolveClefProvider(modelUsed),
  });
}

function isFlashEligiblePr(input: PrClassificationInput): boolean {
  if (input.isExternalContributor) {
    return false;
  }
  if (input.isRenovate) {
    return true;
  }
  return (
    input.changedFiles.length > 0 &&
    input.changedFiles.every(
      (file) => file.endsWith(".md") || file.startsWith("docs/")
    )
  );
}

export function clefClassifierLayer(
  config: ClassifierConfig = DEFAULT_CLASSIFIER_CONFIG
): Layer.Layer<DecisionClassifier, never, WorkersAiRunner> {
  return Layer.effect(
    DecisionClassifier,
    Effect.gen(function* () {
      const ai = yield* WorkersAiRunner;

      return DecisionClassifier.of({
        classifyDocsImpact: (input) =>
          Effect.gen(function* () {
            const state = buildDocsState(input);
            const rawFlash = yield* ai.runClef({
              model: config.flashModel,
              questions: DOCS_IMPACT_QUESTIONS,
              state,
            });
            const decodedFlash = yield* decodeClefResponseEffect(rawFlash);
            const flashResult = yield* interpretDocsResponse(
              decodedFlash,
              config.flashModel
            );
            if (
              config.flashModel === config.fullModel ||
              flashResult.confidence >= config.escalateBelowConfidence
            ) {
              return flashResult;
            }
            const rawFull = yield* ai.runClef({
              model: config.fullModel,
              questions: DOCS_IMPACT_QUESTIONS,
              state,
            });
            const decodedFull = yield* decodeClefResponseEffect(rawFull);
            return yield* interpretDocsResponse(decodedFull, config.fullModel);
          }),
        classifyPr: (input) =>
          Effect.gen(function* () {
            const state = buildPrState(input);
            if (
              config.flashModel === config.fullModel ||
              !isFlashEligiblePr(input)
            ) {
              const rawFull = yield* ai.runClef({
                model: config.fullModel,
                questions: PR_CLASSIFICATION_QUESTIONS,
                state,
              });
              const decodedFull = yield* decodeClefResponseEffect(rawFull);
              return yield* interpretPrResponse(decodedFull, config.fullModel);
            }

            const rawFlash = yield* ai.runClef({
              model: config.flashModel,
              questions: PR_CLASSIFICATION_QUESTIONS,
              state,
            });
            const decodedFlash = yield* decodeClefResponseEffect(rawFlash);
            const flashResult = yield* interpretPrResponse(
              decodedFlash,
              config.flashModel
            );

            if (
              flashResult.confidence >= config.escalateBelowConfidence &&
              flashResult.risk === "low" &&
              !flashResult.hasRedFlags
            ) {
              return flashResult;
            }

            const rawEscalated = yield* ai.runClef({
              model: config.fullModel,
              questions: PR_CLASSIFICATION_QUESTIONS,
              state,
            });
            const decodedEscalated =
              yield* decodeClefResponseEffect(rawEscalated);
            return yield* interpretPrResponse(
              decodedEscalated,
              config.fullModel
            );
          }),
        triageIssue: (input) =>
          Effect.gen(function* () {
            const raw = yield* ai.runClef({
              model: config.fullModel,
              questions: ISSUE_TRIAGE_QUESTIONS,
              state: buildIssueState(input),
            });
            const decoded = yield* decodeClefResponseEffect(raw);
            return yield* interpretIssueResponse(
              decoded,
              input,
              config.fullModel
            );
          }),
      });
    })
  );
}
