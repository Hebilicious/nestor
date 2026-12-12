import assert from "node:assert/strict";

import { Effect } from "effect";

import { testEffect } from "../../../features/support/vitest-adapter.ts";
import { verifyActionUpgrade } from "./action-upgrade.ts";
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

testEffect(
  "Only a complete GitHub Actions version upgrade on the reviewed Renovate head qualifies for automatic merging",
  () =>
    Effect.sync(() => {
      const filename = ".github/workflows/release.yml";
      const pr = makeKazixPullRequest({
        authorLogin: "renovate",
        files: [filename],
        changedFiles: 1,
        headRefName: "renovate/actions-checkout-7.x",
        headRefOid: "abc",
        title: "Update actions/checkout (major)",
        additions: 1,
        deletions: 1,
      });
      const patch =
        "-      - uses: actions/checkout@v6.0.2\n+      - uses: actions/checkout@v7.0.1";
      const file = {
        filename,
        patch,
        additions: 1,
        deletions: 1,
        status: "modified",
      };
      assert.equal(verifyActionUpgrade(pr, { files: [file] }), true);
      const grouped = [
        "-      - uses: actions/setup-node@v9",
        "-      - uses: actions/cache@v3",
        "+      - uses: actions/setup-node@v10",
        "+      - uses: actions/cache@v4",
        "       - name: Set up pnpm",
        "-        uses: pnpm/action-setup@v4.1.0",
        "+        uses: pnpm/action-setup@v4.2.0",
      ].join("\n");
      assert.equal(
        verifyActionUpgrade(
          { ...pr, additions: 3, deletions: 3 },
          { files: [{ ...file, additions: 3, deletions: 3, patch: grouped }] }
        ),
        true
      );
      for (const changed of [
        patch.replace("actions/checkout@v7", "another/checkout@v7"),
        patch.replace("v7.0.1", "v6.0.2"),
        patch.replace("v7.0.1", "v6.0.1"),
        patch.replace("v7.0.1", "main"),
        patch.replace("v7.0.1", "v7"),
        patch.replace("checkout@v7", "checkout/sub@v7"),
        patch.replace("v7.0.1", "a".repeat(40)),
        patch.replace("v7.0.1", "v7.0.1 # changed"),
        patch.replaceAll(
          "actions/checkout",
          "org/project/.github/workflows/build.yml"
        ),
        "-    permissions: read-all\n+    permissions: write-all",
        "-      run: echo ok\n+      run: echo changed",
        patch.replace("v7", "v5"),
        patch.replace("checkout@v7", "other@v7"),
        `${patch}\n+      run: echo changed`,
        patch.replace("+      -", "+    -"),
        "",
      ]) {
        assert.equal(
          verifyActionUpgrade(pr, { files: [{ ...file, patch: changed }] }),
          false
        );
      }
      const verified = { ...pr, verifiedActionUpgradeHead: pr.headRefOid };
      const options = { crossModelReviewApproved: false, maxLoc: 400 };
      assert.equal(
        evaluatePullRequestPolicy(verified, options).outcome,
        "deterministic_automerge_action_upgrade"
      );
      for (const change of [
        { headRefOid: "changed" },
        { checksState: "FAILURE" as const },
        { isCrossRepository: true },
        { hasUnresolvedReviewThreads: true },
        { isDraft: true },
        { mergeable: "CONFLICTING" },
      ]) {
        assert.notEqual(
          evaluatePullRequestPolicy({ ...verified, ...change }, options)
            .outcome,
          "deterministic_automerge_action_upgrade"
        );
      }
    })
);
