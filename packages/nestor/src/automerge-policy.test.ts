import assert from "node:assert/strict";

import { Effect } from "effect";

import { testEffect } from "../../../features/support/vitest-adapter.ts";
import { evaluatePullRequestPolicy } from "./automerge-policy.ts";
import type { GitHubPullRequestSummary } from "./github.ts";

function makeKazixPullRequest(
  overrides: Partial<GitHubPullRequestSummary> = {}
): GitHubPullRequestSummary {
  return {
    additions: 18,
    authorAssociation: "NONE",
    authorLogin: "app/kazix-app",
    autoMergeEnabled: false,
    baseRefName: "main",
    body: "## Releases\n\n### core (core@0.2.0)",
    changedFiles: 3,
    checkContexts: [],
    checksState: "SUCCESS",
    createdAt: "2026-12-09T00:00:00Z",
    deletions: 4,
    files: [
      "packages/core/package.json",
      "packages/core/CHANGELOG.md",
      ".kazix/notes/add-streaming.json",
    ],
    hasUnresolvedReviewThreads: false,
    headRefName: "kazix-release/main",
    headRefOid: "kazixhead123",
    id: "PR_kazix_1",
    isCrossRepository: false,
    isDraft: false,
    labels: [],
    mergeStateStatus: "CLEAN",
    mergeable: "MERGEABLE",
    number: 77,
    title: "Release core 0.2.0",
    updatedAt: "2026-12-09T00:05:00Z",
    ...overrides,
  };
}

testEffect(
  "automerge-policy deterministically auto-merges green kazix-release/* PRs and blocks unexpected paths, failing CI, or forks",
  () =>
    Effect.sync(() => {
      const policyOptions = {
        crossModelReviewApproved: false,
        maxLoc: 400,
      };

      const greenJsRustRelease = evaluatePullRequestPolicy(
        makeKazixPullRequest({
          files: [
            "packages/core/package.json",
            "jsr.json",
            "crates/cli/Cargo.toml",
            "Cargo.lock",
            "CHANGELOG.md",
            ".kazix/notes/add-streaming.json",
            ".kazix/releases/core/0.2.0/release.md",
          ],
        }),
        policyOptions
      );
      assert.equal(
        greenJsRustRelease.outcome,
        "deterministic_automerge_release"
      );
      assert.equal(greenJsRustRelease.kind, "release");

      const dirtyCodeFile = evaluatePullRequestPolicy(
        makeKazixPullRequest({
          files: ["packages/core/package.json", "src/index.ts"],
        }),
        policyOptions
      );
      assert.equal(dirtyCodeFile.outcome, "needs_review");
      assert.equal(dirtyCodeFile.kind, "release");

      const failingChecks = evaluatePullRequestPolicy(
        makeKazixPullRequest({ checksState: "FAILURE" }),
        policyOptions
      );
      assert.equal(failingChecks.outcome, "needs_review");

      const spoofedFork = evaluatePullRequestPolicy(
        makeKazixPullRequest({
          authorLogin: "external-fork-user",
          isCrossRepository: true,
        }),
        policyOptions
      );
      assert.equal(spoofedFork.outcome, "external_needs_review");
    })
);
