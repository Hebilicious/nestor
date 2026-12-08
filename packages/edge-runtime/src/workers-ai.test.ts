import assert from "node:assert/strict";

import {
  DEFAULT_CLASSIFIER_CONFIG,
  DecisionClassifier,
  clefClassifierLayer,
} from "@nestor/acidcat/nestor-classifier";
import { Effect, Layer } from "effect";

import { testEffect } from "../../../features/support/vitest-adapter.ts";
import { workersAiRunnerLayer } from "./workers-ai.ts";
import type { CloudflareClefPayload, WorkersAiBinding } from "./workers-ai.ts";

testEffect(
  "workersAiRunnerLayer maps DecisionClassifier questions to Cloudflare Clef schema and decodes noul/choice/score responses",
  () =>
    Effect.gen(function* () {
      const seenCalls: {
        readonly model: string;
        readonly payload: CloudflareClefPayload;
      }[] = [];

      const binding: WorkersAiBinding = {
        run: async (model, payload) => {
          seenCalls.push({ model, payload });
          return await Promise.resolve({
            answers: {
              breakingChange: { noul: 0.04, type: "noul" },
              category: {
                choice: "renovate",
                confidence: 0.96,
                probabilities: {
                  bugfix: 0.02,
                  renovate: 0.96,
                  security: 0.02,
                },
                type: "choice",
              },
              decision: {
                choice: "automerge",
                confidence: 0.94,
                probabilities: { automerge: 0.94, needs_review: 0.06 },
                type: "choice",
              },
              docsImpact: { noul: 0.12, type: "noul" },
              hasRedFlags: { noul: 0.03, type: "noul" },
              risk: {
                choice: "low",
                confidence: 0.95,
                probabilities: { high: 0.01, low: 0.95, medium: 0.04 },
                type: "choice",
              },
            },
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
      assert.equal(result.risk, "low");
      assert.equal(result.category, "renovate");
      assert.equal(result.confidence, 0.94);
      assert.equal(result.modelUsed, "@cf/cloudflare/clef-flash");

      assert.equal(seenCalls.length, 1);
      assert.equal(seenCalls[0]?.model, "@cf/cloudflare/clef-flash");
      assert.equal(seenCalls[0]?.payload.model, "clef-flash");
      assert.equal(seenCalls[0]?.payload.questions.category?.type, "choice");
      assert.equal(
        seenCalls[0]?.payload.questions.breakingChange?.type,
        "noul"
      );
      assert.equal(seenCalls[0]?.payload.questions.confidence, undefined);
      const decisionQuestion = seenCalls[0]?.payload.questions.decision;
      assert.equal(decisionQuestion?.type, "choice");
      if (decisionQuestion?.type === "choice") {
        assert.ok(
          decisionQuestion.criteria.automerge !== undefined &&
            decisionQuestion.criteria.automerge !== null &&
            decisionQuestion.criteria.automerge.includes("auto-merge")
        );
      }

      const lowScoreLayer = clefClassifierLayer(DEFAULT_CLASSIFIER_CONFIG).pipe(
        Layer.provide(
          workersAiRunnerLayer({
            run: async (model) =>
              await Promise.resolve({
                answers: {
                  actionable: { noul: 0.92, type: "noul" },
                  confidence: {
                    confidence: 0.99,
                    probabilities: {
                      "0": 0.9,
                      "1": 0.05,
                      "2": 0.03,
                      "3": 0.01,
                      "4": 0.01,
                    },
                    score: 0.4,
                    type: "score",
                  },
                  kind: {
                    choice: "issue",
                    confidence: 0.95,
                    probabilities: { docs: 0.05, issue: 0.95 },
                    type: "choice",
                  },
                  priority: {
                    choice: "medium",
                    confidence: 0.9,
                    probabilities: { high: 0.05, low: 0.05, medium: 0.9 },
                    type: "choice",
                  },
                },
                model,
              }),
          })
        )
      );

      const lowResult = yield* Effect.gen(function* () {
        const classifier = yield* DecisionClassifier;
        return yield* classifier.triageIssue({
          author: "Hebilicious",
          body: "Needs clearer repro steps",
          isExternalAuthor: false,
          labels: [],
          number: 8,
          repo: "Hebilicious/gommage",
          title: "Investigate edge case",
        });
      }).pipe(Effect.provide(lowScoreLayer));

      assert.equal(lowResult.confidence, 0.1);
    })
);
