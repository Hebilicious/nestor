import assert from "node:assert/strict";

import { Effect } from "effect";

import { testEffect } from "../../../features/support/vitest-adapter.ts";
import {
  evaluatePullRequestPolicy,
  shouldFetchPrDiff,
} from "./automerge-policy.ts";
import type { GitHubPullRequestSummary } from "./github.ts";
import { completeDiff } from "./pr-diff.ts";

function makeKazixPullRequest(
  overrides: Partial<GitHubPullRequestSummary> = {}
): GitHubPullRequestSummary {
  const files = overrides.files ?? [
    "packages/core/package.json",
    "packages/core/CHANGELOG.md",
    ".kazix/notes/add-streaming.json",
  ];
  return {
    additions: 18,
    authorAssociation: "NONE",
    authorLogin: "app/kazix-app",
    autoMergeEnabled: false,
    baseRefName: "main",
    body: "## Releases\n\n### core (core@0.2.0)",
    changedFiles: overrides.changedFiles ?? files.length,
    checkContexts: [],
    checksState: "SUCCESS",
    createdAt: "2026-12-09T00:00:00Z",
    deletions: 4,
    files,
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
  "A green major workflow update needs classification on its current diff",
  () =>
    Effect.sync(() => {
      const options = { crossModelReviewApproved: false };
      const pr = makeKazixPullRequest({
        authorLogin: "renovate",
        headRefName: "renovate/major",
        title: "Major dependency update",
        files: [".github/workflows/ci.yml"],
        changedFiles: 1,
        headRefOid: "current",
        additions: 1,
        deletions: 1,
      });
      const diff = {
        head: "current",
        files: pr.files,
        additions: 1,
        deletions: 1,
        patch: "- uses: org/tool@v1\n+ uses: org/tool@v2",
      };
      const ready = { ...pr, diff };
      assert.equal(
        evaluatePullRequestPolicy(ready, options).outcome,
        "classify"
      );
      for (const blocked of [
        pr,
        { ...ready, headRefOid: "new" },
        { ...ready, checksState: "FAILURE" as const },
        { ...ready, isDraft: true },
        { ...ready, hasUnresolvedReviewThreads: true },
        { ...ready, mergeable: "CONFLICTING" },
        { ...ready, files: [".env.production"] },
      ]) {
        assert.equal(
          evaluatePullRequestPolicy(blocked, options).outcome,
          "needs_review"
        );
      }
      assert.equal(
        evaluatePullRequestPolicy(
          { ...ready, isCrossRepository: true },
          options
        ).outcome,
        "external_needs_review"
      );
    })
);

testEffect(
  "automerge-policy ignores owner feature PRs and drafts unless Nestor-owned via branch, label, or ledger",
  () =>
    Effect.sync(() => {
      const ownerFeaturePr = makeKazixPullRequest({
        authorAssociation: "OWNER",
        authorLogin: "Hebilicious",
        changedFiles: 1,
        files: ["src/feature.ts"],
        headRefName: "feat/new-install-ux",
        headRefOid: "ownerhead123",
        isDraft: false,
        labels: [],
        number: 64,
        title: "feat: new install ux",
      });
      const ownerDraftPr = {
        ...ownerFeaturePr,
        headRefName: "wip/scope-diagnostics",
        isDraft: true,
        number: 65,
      };
      const readyDiff = {
        additions: 18,
        deletions: 4,
        files: ["src/feature.ts"],
        head: "ownerhead123",
        patch: "+export const ok = true;",
      };

      assert.equal(
        evaluatePullRequestPolicy(ownerFeaturePr, {
          crossModelReviewApproved: true,
        }).outcome,
        "owner_ignored"
      );
      assert.equal(
        evaluatePullRequestPolicy(ownerFeaturePr, {
          crossModelReviewApproved: true,
        }).prClass,
        "owner"
      );
      assert.equal(
        evaluatePullRequestPolicy(ownerDraftPr, {
          crossModelReviewApproved: false,
        }).outcome,
        "owner_ignored"
      );
      assert.equal(shouldFetchPrDiff(ownerFeaturePr), false);
      assert.equal(shouldFetchPrDiff(ownerDraftPr), false);

      const nestorBranchPr = {
        ...ownerFeaturePr,
        diff: readyDiff,
        headRefName: "nestor/skills-sync",
      };
      assert.equal(shouldFetchPrDiff(nestorBranchPr), true);
      assert.equal(
        evaluatePullRequestPolicy(nestorBranchPr, {
          crossModelReviewApproved: true,
        }).outcome,
        "classify"
      );

      const nestorLabelPr = {
        ...ownerFeaturePr,
        diff: readyDiff,
        labels: ["nestor"],
      };
      assert.equal(shouldFetchPrDiff(nestorLabelPr), true);
      assert.equal(
        evaluatePullRequestPolicy(nestorLabelPr, {
          crossModelReviewApproved: true,
        }).outcome,
        "classify"
      );

      const ledgerTrackedPr = {
        ...ownerFeaturePr,
        diff: readyDiff,
      };
      assert.equal(
        evaluatePullRequestPolicy(ledgerTrackedPr, {
          crossModelReviewApproved: true,
          trackedByNestorLedger: true,
        }).outcome,
        "classify"
      );

      const spoofedFork = {
        ...nestorBranchPr,
        authorAssociation: "NONE",
        authorLogin: "external-user",
        isCrossRepository: true,
        labels: ["nestor"],
      };
      assert.equal(shouldFetchPrDiff(spoofedFork), false);
      assert.equal(
        evaluatePullRequestPolicy(spoofedFork, {
          crossModelReviewApproved: true,
          trackedByNestorLedger: true,
        }).outcome,
        "external_needs_review"
      );
    })
);

testEffect("Partial GitHub comparisons cannot authorize classification", () =>
  Effect.sync(() => {
    const file = {
      filename: "package.json",
      status: "modified",
      additions: 1,
      deletions: 1,
      patch: "-old\n+new",
    };
    const second = { ...file, filename: "lockfile" };
    const pr = makeKazixPullRequest({
      files: [file.filename, second.filename],
      changedFiles: 2,
      additions: 2,
      deletions: 2,
    });
    assert.ok(completeDiff(pr, { files: [file, second] }));
    for (const files of [
      [file],
      [file, file],
      [file, { ...second, patch: "+new" }],
      [file, { ...second, patch: "" }],
      [file, { ...second, status: "renamed" }],
    ]) {
      assert.equal(completeDiff(pr, { files }), null);
    }
  })
);

testEffect(
  "Compare every file but omit generated lockfiles from classifier input",
  () =>
    Effect.sync(() => {
      for (const filename of [
        "packages/app/pnpm-lock.yaml",
        "Cargo.lock",
        "package-lock.json",
        "yarn.lock",
        "bun.lock",
        "uv.lock",
      ]) {
        const lock = {
          filename,
          status: "modified",
          additions: 604,
          deletions: 870,
        };
        const source = {
          filename: "package.json",
          status: "modified",
          patch: "-old\n+new",
          additions: 1,
          deletions: 1,
        };
        const pr = makeKazixPullRequest({
          files: [filename, source.filename],
          changedFiles: 2,
          additions: 605,
          deletions: 871,
        });
        assert.deepEqual(completeDiff(pr, { files: [lock, source] }), {
          head: pr.headRefOid,
          files: ["package.json"],
          additions: 1,
          deletions: 1,
          patch: 'modified "package.json"\n-old\n+new',
        });
        assert.equal(completeDiff(pr, { files: [source] }), null);
        assert.equal(
          completeDiff(
            {
              ...pr,
              files: [filename],
              changedFiles: 1,
              additions: 604,
              deletions: 870,
            },
            { files: [lock] }
          ),
          null
        );
      }
    })
);
