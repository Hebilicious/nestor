import { NestorUpstreamErrorSchema } from "@nestor/acidcat/nestor";
import type { NestorUpstreamError } from "@nestor/acidcat/nestor";
import {
  DEFAULT_CLASSIFIER_CONFIG,
  WorkersAiRunner,
} from "@nestor/acidcat/nestor-classifier";
import type {
  ClefAnswer,
  ClefQuestion,
  ClefRunInput,
  ClefRunResponse,
} from "@nestor/acidcat/nestor-classifier";
import { Effect, Layer, Predicate, Result, Schema } from "effect";

export type CloudflareQuestion =
  | {
      readonly criteria: Record<string, string | null>;
      readonly instructions: string;
      readonly type: "choice";
    }
  | {
      readonly instructions: string;
      readonly type: "noul";
    }
  | {
      readonly criteria: readonly string[];
      readonly instructions: string;
      readonly type: "score";
    };

export interface CloudflareClefPayload {
  readonly model: string;
  readonly questions: Record<string, CloudflareQuestion>;
  readonly state: Schema.JsonObject;
}

export interface WorkersAiBinding {
  // BOUNDARY: Cloudflare env.AI.run accepts untyped model payloads and returns runtime JSON.
  readonly run: (
    model: string,
    inputs: CloudflareClefPayload
  ) => Promise<unknown>;
}

const SCORE_LEVEL_CRITERIA = [
  "Very low confidence",
  "Low confidence",
  "Moderate confidence",
  "High confidence",
  "Very high confidence",
] as const;

const CloudflareNoulAnswerSchema = Schema.Struct({
  noul: Schema.Number,
  type: Schema.Literal("noul"),
});

const CloudflareChoiceAnswerSchema = Schema.Struct({
  choice: Schema.String,
  confidence: Schema.Number,
  probabilities: Schema.Record(Schema.String, Schema.Number),
  type: Schema.Literal("choice"),
});

const CloudflareScoreAnswerSchema = Schema.Struct({
  confidence: Schema.Number,
  probabilities: Schema.optionalKey(
    Schema.Record(Schema.String, Schema.Number)
  ),
  score: Schema.Number,
  type: Schema.Literal("score"),
});

const CloudflareClefAnswerSchema = Schema.Union([
  CloudflareNoulAnswerSchema,
  CloudflareChoiceAnswerSchema,
  CloudflareScoreAnswerSchema,
]);

const CloudflareClefResponseSchema = Schema.Struct({
  answers: Schema.Record(Schema.String, CloudflareClefAnswerSchema),
  model: Schema.optionalKey(Schema.String),
});

function toCloudflareQuestion(question: ClefQuestion): CloudflareQuestion {
  if (question.type === "noul") {
    return {
      instructions: question.prompt,
      type: "noul",
    };
  }
  if (question.type === "choice") {
    const criteria: Record<string, string | null> = {};
    for (const choice of question.choices ?? []) {
      criteria[choice] = question.choiceCriteria?.[choice] ?? null;
    }
    return {
      criteria,
      instructions: question.prompt,
      type: "choice",
    };
  }
  return {
    criteria: [...SCORE_LEVEL_CRITERIA],
    instructions: question.prompt,
    type: "score",
  };
}

function toCloudflarePayload(input: ClefRunInput): CloudflareClefPayload {
  const questions: Record<string, CloudflareQuestion> = {};
  for (const question of input.questions) {
    questions[question.id] = toCloudflareQuestion(question);
  }
  return {
    model: input.model.replace(/^@cf\/cloudflare\//u, ""),
    questions,
    state: input.state,
  };
}

function mapCloudflareAnswer(
  id: string,
  entry: typeof CloudflareClefAnswerSchema.Type
): ClefAnswer {
  if (entry.type === "noul") {
    const yesProb = Math.min(1, Math.max(0, entry.noul));
    const answer = yesProb >= 0.5;
    return {
      answer,
      id,
      probability: answer ? yesProb : 1 - yesProb,
    };
  }
  if (entry.type === "choice") {
    return {
      answer: entry.choice,
      choices: Object.entries(entry.probabilities).map(
        ([label, probability]) => ({ label, probability })
      ),
      id,
      probability: entry.confidence,
    };
  }
  const normalizedScore = Math.min(1, Math.max(0, entry.score / 4));
  return {
    answer: normalizedScore,
    id,
    probability: normalizedScore,
  };
}

function toWorkersAiUpstreamError(cause: unknown): NestorUpstreamError {
  return NestorUpstreamErrorSchema.make({
    message: cause instanceof Error ? cause.message : String(cause),
    service: "cloudflare-workers-ai",
    status: 502,
  });
}

// BOUNDARY: Validate Cloudflare Workers AI Clef response payload with Effect Schema.
function decodeClefResponse(
  requestedModel: string,
  raw: unknown
): Effect.Effect<ClefRunResponse, NestorUpstreamError> {
  return Schema.decodeUnknownEffect(CloudflareClefResponseSchema)(raw).pipe(
    Effect.map((parsed): ClefRunResponse => ({
      answers: Object.entries(parsed.answers).map(([id, entry]) =>
        mapCloudflareAnswer(id, entry)
      ),
      model: requestedModel,
    })),
    Effect.mapError((cause) =>
      NestorUpstreamErrorSchema.make({
        message: `Workers AI Clef response validation failed: ${String(cause)}`,
        service: "cloudflare-workers-ai",
        status: 502,
      })
    )
  );
}

interface LongContextOptions {
  readonly apiKey: string;
  readonly send?: (request: Request) => Promise<Response>;
}

function classifyLongContext(input: ClefRunInput, options: LongContextOptions) {
  const model = DEFAULT_CLASSIFIER_CONFIG.jevModel;
  return Effect.tryPromise({
    catch: () =>
      NestorUpstreamErrorSchema.make({
        service: "typesafe",
        status: 502,
        message: "Jev long-context classification failed.",
      }),
    try: async () => {
      const request = new Request("https://api.typesafe.ai/v1/systemone", {
        method: "POST",
        redirect: "error",
        headers: {
          Authorization: `Bearer ${options.apiKey}`,
          "Content-Type": "application/json",
          "TypeSafe-Danger-Zone-Long-Context": "true",
        },
        body: JSON.stringify({ ...toCloudflarePayload(input), model }),
      });
      const response = await (options.send ?? fetch)(request);
      if (!response.ok) {
        throw new Error("TypeSafe request failed");
      }
      const responseBody: unknown = await response.json();
      return responseBody;
    },
  }).pipe(Effect.flatMap((raw) => decodeClefResponse(model, raw)));
}

/** Concrete Cloudflare `env.AI` runtime adapter implementing WorkersAiRunner. */
export function workersAiRunnerLayer(
  binding: WorkersAiBinding,
  longContext?: LongContextOptions
): Layer.Layer<WorkersAiRunner> {
  return Layer.succeed(
    WorkersAiRunner,
    WorkersAiRunner.of({
      runClef: (input: ClefRunInput) =>
        Effect.gen(function* () {
          const result = yield* Effect.tryPromise({
            catch: toWorkersAiUpstreamError,
            try: async () =>
              await binding.run(input.model, toCloudflarePayload(input)),
          }).pipe(Effect.result);
          if (Result.isSuccess(result)) {
            return yield* decodeClefResponse(input.model, result.success);
          }
          if (
            longContext !== undefined &&
            Predicate.isString(input.state.diff) &&
            /request requires [\d,]+ tokens; the maximum is [\d,]+|context length exceeded/iu.test(
              result.failure.message
            )
          ) {
            return yield* classifyLongContext(input, longContext);
          }
          return yield* Effect.fail(result.failure);
        }),
    })
  );
}
