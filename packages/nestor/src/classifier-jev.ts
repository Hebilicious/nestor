import { Context, Effect, Layer } from "effect";
import type { Schema } from "effect";

import type { ClefQuestion } from "./classifier-clef.ts";
import {
  DOCS_IMPACT_QUESTIONS,
  ISSUE_TRIAGE_QUESTIONS,
  PR_CLASSIFICATION_QUESTIONS,
} from "./classifier-clef.ts";
import type {
  ClassifierConfig,
  DocsImpactInput,
  IssueTriageInput,
  PrClassificationInput,
} from "./classifier.ts";
import {
  DEFAULT_CLASSIFIER_CONFIG,
  DecisionClassifier,
  decodeDocsImpactEffect,
  decodeIssueTriageEffect,
  decodePrClassificationEffect,
} from "./classifier.ts";
import type { NestorUpstreamError } from "./contracts.ts";

export interface JevEvaluateRequest {
  readonly model: string;
  readonly schema: readonly ClefQuestion[];
  readonly state: Schema.JsonObject;
}

/** Swappable Jev System One HTTP/client port behind the same DecisionClassifier service. */
export class JevTransport extends Context.Service<
  JevTransport,
  {
    readonly evaluate: (
      request: JevEvaluateRequest
    ) => Effect.Effect<Schema.JsonObject, NestorUpstreamError>;
  }
>()("nestor/JevTransport") {}

function prState(input: PrClassificationInput): Schema.JsonObject {
  return {
    author: input.author,
    body: input.body,
    changedFiles: [...input.changedFiles],
    diffLines: input.diffLines,
    diffSummary: input.diffSummary,
    isExternalContributor: input.isExternalContributor,
    isRenovate: input.isRenovate,
    labels: [...input.labels],
    number: input.number,
    repo: input.repo,
    title: input.title,
  };
}

function issueState(input: IssueTriageInput): Schema.JsonObject {
  return {
    author: input.author,
    body: input.body,
    isExternalAuthor: input.isExternalAuthor,
    labels: [...input.labels],
    number: input.number,
    repo: input.repo,
    title: input.title,
  };
}

function docsState(input: DocsImpactInput): Schema.JsonObject {
  return {
    changedFiles: [...input.changedFiles],
    commitMessage: input.commitMessage,
    mergedPrNumber: input.mergedPrNumber,
    prTitle: input.prTitle,
    repo: input.repo,
  };
}

function withJevMetadata(
  raw: Schema.JsonObject,
  modelUsed: string
): Schema.JsonObject {
  return Object.fromEntries([
    ...Object.entries(raw),
    ["modelUsed", modelUsed],
    ["provider", "jev"],
  ]);
}

/** Swappable Jev (`jev-1.14`) DecisionClassifier implementation behind the unified Effect service. */
export function jevClassifierLayer(
  config: ClassifierConfig = DEFAULT_CLASSIFIER_CONFIG
): Layer.Layer<DecisionClassifier, never, JevTransport> {
  return Layer.effect(
    DecisionClassifier,
    Effect.gen(function* () {
      const transport = yield* JevTransport;

      return DecisionClassifier.of({
        classifyDocsImpact: (input) =>
          Effect.gen(function* () {
            const raw = yield* transport.evaluate({
              model: config.jevModel,
              schema: DOCS_IMPACT_QUESTIONS,
              state: docsState(input),
            });
            return yield* decodeDocsImpactEffect(
              withJevMetadata(raw, config.jevModel)
            );
          }),
        classifyPr: (input) =>
          Effect.gen(function* () {
            const raw = yield* transport.evaluate({
              model: config.jevModel,
              schema: PR_CLASSIFICATION_QUESTIONS,
              state: prState(input),
            });
            return yield* decodePrClassificationEffect(
              withJevMetadata(raw, config.jevModel)
            );
          }),
        triageIssue: (input) =>
          Effect.gen(function* () {
            const raw = yield* transport.evaluate({
              model: config.jevModel,
              schema: ISSUE_TRIAGE_QUESTIONS,
              state: issueState(input),
            });
            return yield* decodeIssueTriageEffect(
              withJevMetadata(raw, config.jevModel)
            );
          }),
      });
    })
  );
}
