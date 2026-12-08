import { NestorUpstreamErrorSchema } from "@nestor/acidcat/nestor";
import type { NestorUpstreamError } from "@nestor/acidcat/nestor";
import {
  ClefRunResponseSchema,
  WorkersAiRunner,
} from "@nestor/acidcat/nestor-classifier";
import type {
  ClefRunInput,
  ClefRunResponse,
} from "@nestor/acidcat/nestor-classifier";
import { Effect, Layer, Schema } from "effect";

export interface WorkersAiBinding {
  // BOUNDARY: Cloudflare env.AI.run accepts untyped model payloads and returns runtime JSON.
  readonly run: (
    model: string,
    inputs: Record<string, unknown>
  ) => Promise<unknown>;
}

function toWorkersAiUpstreamError(cause: unknown): NestorUpstreamError {
  return NestorUpstreamErrorSchema.make({
    message: cause instanceof Error ? cause.message : String(cause),
    service: "cloudflare-workers-ai",
    status: 502,
  });
}

// BOUNDARY: Validate Workers AI binding runtime payload with Effect Schema.
function decodeClefResponse(
  raw: unknown
): Effect.Effect<ClefRunResponse, NestorUpstreamError> {
  return Schema.decodeUnknownEffect(ClefRunResponseSchema)(raw).pipe(
    Effect.mapError((cause) =>
      NestorUpstreamErrorSchema.make({
        message: `Workers AI Clef response validation failed: ${String(cause)}`,
        service: "cloudflare-workers-ai",
        status: 502,
      })
    )
  );
}

/** Concrete Cloudflare `env.AI` runtime adapter implementing WorkersAiRunner. */
export function workersAiRunnerLayer(
  binding: WorkersAiBinding
): Layer.Layer<WorkersAiRunner> {
  return Layer.succeed(
    WorkersAiRunner,
    WorkersAiRunner.of({
      runClef: (input: ClefRunInput) =>
        Effect.tryPromise({
          catch: toWorkersAiUpstreamError,
          try: async () =>
            await binding.run(input.model, {
              questions: [...input.questions],
              state: input.state,
            }),
        }).pipe(Effect.flatMap(decodeClefResponse)),
    })
  );
}
