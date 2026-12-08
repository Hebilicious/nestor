import assert from "node:assert/strict";

import {
  DEFAULT_CLASSIFIER_CONFIG,
  DecisionClassifier,
  clefClassifierLayer,
} from "@nestor/acidcat/nestor-classifier";
import { Effect, Layer } from "effect";

import { testEffect } from "../../../features/support/vitest-adapter.ts";
import { workersAiRunnerLayer } from "./workers-ai.ts";
import type { WorkersAiBinding } from "./workers-ai.ts";

testEffect(
  "workersAiRunnerLayer adapts Cloudflare env.AI.run to DecisionClassifier",
  () =>
    Effect.gen(function* () {
      const seenModels: string[] = [];
      const binding: WorkersAiBinding = {
        run: async (model) => {
          seenModels.push(model);
          return await Promise.resolve({
            answers: [
              { answer: "low", id: "risk" },
              { answer: "renovate", id: "category" },
              { answer: false, id: "breakingChange" },
              { answer: false, id: "docsImpact" },
              { answer: false, id: "hasRedFlags" },
              { answer: "automerge", id: "decision", probability: 0.93 },
              { answer: 0.93, id: "confidence" },
            ],
            model,
          });
        },
      };

      const classifierLayer = clefClassifierLayer(
        DEFAULT_CLASSIFIER_CONFIG
      ).pipe(Layer.provide(workersAiRunnerLayer(binding)));

      const result = yield* Effect.gen(function* () {
        const classifier = yield* DecisionClassifier;
        return yield* classifier.classifyPr({
          author: "renovate[bot]",
          body: "Routine patch update",
          changedFiles: ["pnpm-lock.yaml"],
          diffLines: 14,
          diffSummary: "1 file changed",
          isExternalContributor: false,
          isRenovate: true,
          labels: ["dependencies"],
          number: 7,
          repo: "Hebilicious/gommage",
          title: "chore(deps): update lockfile",
        });
      }).pipe(Effect.provide(classifierLayer));

      assert.equal(result.decision, "automerge");
      assert.equal(result.modelUsed, "@cf/cloudflare/clef-flash");
      assert.deepEqual(seenModels, ["@cf/cloudflare/clef-flash"]);
    })
);
