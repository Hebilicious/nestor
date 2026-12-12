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
      assert.equal(result.modelUsed, "@cf/cloudflare/clef-2");

      assert.equal(seenCalls.length, 1);
      assert.equal(seenCalls[0]?.model, "@cf/cloudflare/clef-2");
      assert.equal(seenCalls[0]?.payload.model, "clef-2");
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

const choice = (value: string) => ({
  type: "choice",
  choice: value,
  confidence: 0.9,
  probabilities: { [value]: 0.91 },
});

testEffect(
  "Only PR context overflow routes the same diff and description to Jev long context",
  () =>
    Effect.gen(function* () {
      let error =
        "AiError: Request requires 72636 tokens; the maximum is 65536";
      const requests: Request[] = [];
      const layer = clefClassifierLayer().pipe(
        Layer.provide(
          workersAiRunnerLayer(
            {
              run: async () => await Promise.reject(new Error(error)),
            },
            {
              apiKey: "fixture",
              send: async (request) => {
                requests.push(request);
                const no = { type: "noul", noul: 0.01 };
                return await Promise.resolve(
                  Response.json({
                    answers: {
                      risk: choice("low"),
                      decision: choice("automerge"),
                      category: choice("renovate"),
                      breakingChange: no,
                      docsImpact: no,
                      hasRedFlags: no,
                    },
                  })
                );
              },
            }
          )
        )
      );
      const classify = Effect.gen(function* () {
        const classifier = yield* DecisionClassifier;
        return yield* classifier.classifyPr({
          repo: "owner/repo",
          author: "renovate",
          body: "release notes",
          changedFiles: ["manifest"],
          diff: "+change",
          diffSummary: "1 file",
          diffLines: 1,
          isExternalContributor: false,
          isRenovate: true,
          number: 1,
          labels: [],
          title: "dependency upgrade",
        });
      }).pipe(Effect.provide(layer));
      const decision = yield* classify;
      assert.equal(decision.provider, "jev");
      assert.equal(decision.modelUsed, "jev-1.14.0");
      assert.equal(decision.confidence, 0.91);
      const [request] = requests;
      assert.ok(request);
      assert.equal(request.url, "https://api.typesafe.ai/v1/systemone");
      assert.equal(
        request.headers.get("TypeSafe-Danger-Zone-Long-Context"),
        "true"
      );
      assert.equal(request.headers.get("Authorization"), "Bearer fixture");
      const body = yield* Effect.promise(async () => await request.text());
      assert.ok(body.includes('"diff":"+change"'));
      assert.ok(body.includes('"body":"release notes"'));
      assert.ok(body.includes('"model":"jev-1.14.0"'));
      error = "service unavailable";
      yield* Effect.flip(classify);
      assert.equal(requests.length, 1);
    })
);
