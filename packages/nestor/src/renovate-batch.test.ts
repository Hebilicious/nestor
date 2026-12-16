import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";

import { Effect, Layer } from "effect";

import { nestorSkillText } from "../../../features/support/nestor-skill.ts";
import { testEffect } from "../../../features/support/vitest-adapter.ts";
import { DecisionClassifier } from "./classifier.ts";
import { NestorUpstreamErrorSchema } from "./contracts.ts";
import { getProjectDigest } from "./digest.ts";
import type { GitHubPullRequestSummary, GitHubRepoSnapshot } from "./github.ts";
import { GitHubClient } from "./github.ts";
import { unconfiguredRegistryMetricsLayer } from "./metrics.ts";
import {
  claimNextJob,
  deterministicTokenGeneratorLayer,
  noopAlarmSchedulerLayer,
  reportJobOutcome,
} from "./queue.ts";
import { unconfiguredPackageVersionCheckerLayer } from "./release-verify.ts";
import { NestorStore, nodeSqliteStoreLayer } from "./store.ts";
import { runMaintenanceSweep } from "./sweep.ts";
import { emptyWorkspaceFileFetcherLayer } from "./workspace-discovery.ts";

function makeRenovatePr(
  overrides: Partial<GitHubPullRequestSummary> & {
    readonly headRefOid: string;
    readonly number: number;
    readonly title: string;
  }
): GitHubPullRequestSummary {
  return {
    additions: 12,
    authorAssociation: "NONE",
    authorLogin: "renovate[bot]",
    autoMergeEnabled: false,
    baseRefName: "main",
    body: "Renovate dependency update",
    changedFiles: 2,
    checkContexts: [],
    checksState: "SUCCESS",
    createdAt: "2026-12-09T00:00:00Z",
    deletions: 4,
    files: ["pnpm-lock.yaml", "package.json"],
    hasUnresolvedReviewThreads: false,
    headRefName: `renovate/pr-${String(overrides.number)}`,
    id: `PR_${String(overrides.number)}`,
    isCrossRepository: false,
    isDraft: false,
    labels: ["dependencies"],
    mergeStateStatus: "CLEAN",
    mergeable: "MERGEABLE",
    updatedAt: "2026-12-09T00:05:00Z",
    ...overrides,
  };
}

function makeSnapshot(
  repo: string,
  pullRequests: readonly GitHubPullRequestSummary[]
): GitHubRepoSnapshot {
  return {
    defaultBranch: "main",
    files: {
      nestorSkillText,
      agentsMdText:
        "# AGENTS\n[Nestor](.agents/skills/nestor/SKILL.md)\n\n<!-- nestor:agents-core:start -->\ncore\n<!-- nestor:agents-core:end -->\n",
      cargoTomlText: null,
      ciWorkflowText:
        "uses: actions/checkout@0123456789abcdef0123456789abcdef01234567",
      hasSkillsDir: true,
      jsrJsonText: null,
      kazixConfigText: null,
      kazixPklText: 'name = "gommage"\n',
      moonWorkspaceText: "projects: []",
      oxfmtConfigText: "{}",
      oxlintConfigText: "{}",
      packageJsonText: JSON.stringify({
        name: "@gommage/core",
        version: "0.2.0",
      }),
      pnpmWorkspaceText: "packages:\n  - packages/*",
      pyprojectText: null,
      readmeText:
        "# gommage\n\n<!-- nestor:badges:start -->\nb\n<!-- nestor:badges:end -->\n<!-- nestor:install:start -->\ni\n<!-- nestor:install:end -->\n<!-- nestor:docs:start -->\nd\n<!-- nestor:docs:end -->\n<!-- nestor:license:start -->\nl\n<!-- nestor:license:end -->\n",
      releaseWorkflowText: "uses: Hebilicious/kazix@v1",
      renovateConfigText: '{"extends": ["github>Hebilicious/renovate-config"]}',
      skillNames: [
        "nestor",
        "implement",
        "pr",
        "testing",
        "typescript-best-practices",
      ],
    },
    isArchived: false,
    issues: [],
    latestRelease: "v0.2.0",
    mergedPullRequests: [],
    openIssuesCount: 0,
    openPrsCount: pullRequests.length,
    pullRequests,
    repo,
    stars: 42,
  };
}

interface MutableSnapshotRef {
  current: GitHubRepoSnapshot;
}

function makeSweepLayer(db: DatabaseSync, snapshotRef: MutableSnapshotRef) {
  const storeLayer = nodeSqliteStoreLayer(db);
  const githubLayer = Layer.succeed(
    GitHubClient,
    GitHubClient.of({
      addIssueComment: () =>
        Effect.succeed({ id: 1, url: "https://github.com/test/comment/1" }),
      addLabels: (input) => Effect.succeed([...input.labels]),
      enablePullRequestAutoMerge: (input) =>
        Effect.succeed({
          enabledAt: "2026-12-09T00:00:00Z",
          mergeMethod: "SQUASH",
          number: 1,
          pullRequestId: input.pullRequestId,
        }),
      fetchRepoReleases: () =>
        Effect.succeed({ releaseCount: 0, totalAssetDownloads: 0 }),
      fetchRepoSnapshots: (repos) =>
        Effect.sync(() =>
          repos.includes(snapshotRef.current.repo) ? [snapshotRef.current] : []
        ),
      fetchRepoTraffic: () => Effect.succeed({ clones: [], views: [] }),
    })
  );
  const classifierLayer = Layer.succeed(
    DecisionClassifier,
    DecisionClassifier.of({
      classifyDocsImpact: () =>
        Effect.succeed({
          affectedArea: null,
          confidence: 0.9,
          docsImpact: false,
          modelUsed: "clef-test",
          provider: "clef",
        }),
      classifyPr: (input) =>
        input.number === 20
          ? Effect.fail(
              NestorUpstreamErrorSchema.make({
                service: "cloudflare-workers-ai",
                message: "unavailable",
                status: 503,
              })
            )
          : Effect.succeed({
              breakingChange: false,
              category: "renovate",
              confidence: 0.95,
              decision: "automerge",
              docsImpact: false,
              hasRedFlags: false,
              modelUsed: "clef-test",
              provider: "clef",
              risk: "low",
            }),
      triageIssue: () =>
        Effect.succeed({
          actionable: true,
          confidence: 0.9,
          kind: "issue",
          modelUsed: "clef-test",
          needsHumanConfirmation: false,
          priority: "low",
          provider: "clef",
        }),
    })
  );

  return Layer.mergeAll(
    storeLayer,
    noopAlarmSchedulerLayer,
    deterministicTokenGeneratorLayer("renovate-batch"),
    githubLayer,
    classifierLayer,
    unconfiguredPackageVersionCheckerLayer,
    emptyWorkspaceFileFetcherLayer,
    unconfiguredRegistryMetricsLayer
  );
}

testEffect(
  "sweep batches blocked, conflicting, and major Renovate PRs per repo into one idempotent active job while excluding security and pending routine PRs",
  () =>
    Effect.gen(function* () {
      const db = new DatabaseSync(":memory:");
      const repo = "Hebilicious/gommage";
      const snapshotRef: MutableSnapshotRef = {
        current: makeSnapshot(repo, [
          makeRenovatePr({
            checksState: "FAILURE",
            headRefName: "renovate/effect-4",
            headRefOid: "sha-fail-14",
            number: 14,
            title: "chore(deps): update effect minor",
          }),
          makeRenovatePr({
            checksState: "FAILURE",
            headRefName: "renovate/vite-major",
            headRefOid: "sha-major-12",
            labels: ["dependencies", "major"],
            number: 12,
            title: "chore(deps): update vite to v8 (major)",
          }),
          makeRenovatePr({
            checksState: "SUCCESS",
            headRefName: "renovate/oxlint-conflict",
            headRefOid: "sha-conflict-13",
            mergeable: "CONFLICTING",
            number: 13,
            title: "chore(deps): update oxlint",
          }),
          makeRenovatePr({
            checksState: "SUCCESS",
            headRefName: "renovate/security-alert",
            headRefOid: "sha-sec-15",
            labels: ["security"],
            number: 15,
            title: "fix(deps): vulnerability alert advisory",
          }),
          makeRenovatePr({
            checksState: "PENDING",
            headRefName: "renovate/pending-16",
            headRefOid: "sha-pend-16",
            mergeable: "UNKNOWN",
            number: 16,
            title: "chore(deps): pending minor bump",
          }),
          makeRenovatePr({
            headRefOid: "unavailable",
            number: 20,
            title: "Classifier unavailable",
            diff: {
              head: "unavailable",
              files: ["package.json"],
              additions: 1,
              deletions: 0,
              patch: "+dependency",
            },
          }),
          makeRenovatePr({
            headRefOid: "missing-diff",
            number: 19,
            title: "Missing comparison",
          }),
          makeRenovatePr({
            checksState: "SUCCESS",
            headRefName: "renovate/clean-17",
            headRefOid: "sha-clean-17",
            diff: {
              head: "sha-clean-17",
              files: ["package.json"],
              additions: 1,
              deletions: 0,
              patch: "+dependency",
            },
            number: 17,
            title: "chore(deps): clean patch bump",
          }),
        ]),
      };

      const layer = makeSweepLayer(db, snapshotRef);
      try {
        yield* Effect.gen(function* () {
          const store = yield* NestorStore;
          yield* store.withSyncTx((tx) => {
            tx.upsertRepoPolicy({
              blueprint: "heb-stack",
              docsRepo: null,
              enabled: true,
              overrides: {},
              readmeTemplate: null,
              repo,
              tier: "active",
              updatedAt: "2026-12-09T00:00:00Z",
            });
          });

          const firstSweep = yield* runMaintenanceSweep({});
          assert.equal(firstSweep.jobsEnqueued, 1);

          const jobsAfterFirst = yield* store.withSyncTx((tx) =>
            tx.listLedgerJobs()
          );
          assert.equal(
            jobsAfterFirst.find((job) => job.refNumber === 19)?.status,
            "needs_review"
          );
          assert.equal(
            jobsAfterFirst.find((job) => job.refNumber === 20)?.status,
            "needs_review"
          );
          assert.ok(
            jobsAfterFirst.some(
              (job) =>
                job.refNumber === 17 &&
                job.classifierJson?.modelUsed === "clef-test"
            )
          );
          const batchJobs = jobsAfterFirst.filter(
            (job) =>
              job.repo === repo &&
              job.kind === "renovate" &&
              job.status === "queued"
          );
          assert.equal(batchJobs.length, 1);
          const digest = yield* getProjectDigest({
            repo,
            includePending: true,
          });
          assert.deepEqual(digest.projects[0]?.pending?.[0]?.batchRefs, [
            { number: 12, headRefOid: "sha-major-12" },
            { number: 13, headRefOid: "sha-conflict-13" },
            { number: 14, headRefOid: "sha-fail-14" },
          ]);
          assert.equal(
            batchJobs[0]?.idempotencyKey,
            "Hebilicious/gommage:renovate-batch:12@sha-major-12,13@sha-conflict-13,14@sha-fail-14"
          );
          // Blocked Renovate PRs are batched rather than spammed individually as needs_review.
          const individualRenovateNeedsReview = jobsAfterFirst.filter(
            (job) =>
              job.kind === "renovate" &&
              job.status === "needs_review" &&
              (job.refNumber === 12 ||
                job.refNumber === 13 ||
                job.refNumber === 14)
          );
          assert.equal(individualRenovateNeedsReview.length, 0);

          // Duplicate sweep over same blocked PR/head set does not enqueue another job.
          const duplicateSweep = yield* runMaintenanceSweep({});
          assert.equal(duplicateSweep.jobsEnqueued, 0);

          // Claiming pops the single batch job with full sorted PR list on claim.job.renovateBatch.
          const claimed = yield* claimNextJob({ orchestrator: "t3" });
          assert.ok(claimed.job !== null);
          assert.equal(claimed.job.kind, "renovate");
          assert.equal(claimed.job.refNumber, null);
          assert.ok(claimed.job.renovateBatch !== undefined);
          assert.deepEqual(
            claimed.job.renovateBatch.prs.map((pr) => pr.number),
            [12, 13, 14]
          );

          // Even when a fourth PR fails while the current batch job is claimed/running,
          // at most one active Renovate session is permitted per repo.
          snapshotRef.current = makeSnapshot(repo, [
            ...snapshotRef.current.pullRequests,
            makeRenovatePr({
              checksState: "FAILURE",
              headRefName: "renovate/new-fail-18",
              headRefOid: "sha-fail-18",
              number: 18,
              title: "chore(deps): failing ts update",
            }),
          ]);
          const whileActiveSweep = yield* runMaintenanceSweep({});
          assert.equal(whileActiveSweep.jobsEnqueued, 0);

          // Completing the active batch (`outcome: "done"`) and then sweeping with the updated
          // PR/head set allows one new batch job, while earlier head sets remain idempotent.
          yield* reportJobOutcome({
            claimToken: claimed.job.claimToken,
            headSha: "fixedsha123",
            id: claimed.job.id,
            outcome: "done",
            summary: "Resolved PRs #12, #13, #14",
          });

          const afterDoneNewSetSweep = yield* runMaintenanceSweep({});
          assert.equal(afterDoneNewSetSweep.jobsEnqueued, 1);

          const claimedSecond = yield* claimNextJob({ orchestrator: "t3" });
          assert.ok(claimedSecond.job !== null);
          assert.deepEqual(
            claimedSecond.job.renovateBatch?.prs.map((pr) => pr.number),
            [12, 13, 14, 18]
          );
        }).pipe(Effect.provide(layer));
      } finally {
        db.close();
      }
    })
);

testEffect(
  "sweep supersedes stale queued Renovate batches when open blocked PRs change or clear",
  () =>
    Effect.gen(function* () {
      const db = new DatabaseSync(":memory:");
      const repo = "Hebilicious/vue-query-nuxt";
      const snapshotRef = {
        current: makeSnapshot(repo, [
          makeRenovatePr({
            checksState: "FAILURE",
            headRefName: "renovate/old-60",
            headRefOid: "sha-60",
            number: 60,
            title: "chore(deps): update dependency foo to v2",
          }),
          makeRenovatePr({
            checksState: "FAILURE",
            headRefName: "renovate/major-61",
            headRefOid: "sha-61",
            number: 61,
            title: "chore(deps): update dependency bar to v3",
          }),
        ]),
      };

      const layer = makeSweepLayer(db, snapshotRef);
      try {
        yield* Effect.gen(function* () {
          const store = yield* NestorStore;
          yield* store.withSyncTx((tx) => {
            tx.upsertRepoPolicy({
              blueprint: "nuxt-module",
              docsRepo: null,
              enabled: true,
              overrides: {},
              readmeTemplate: null,
              repo,
              tier: "maintenance",
              updatedAt: "2026-12-09T00:00:00Z",
            });
          });

          const first = yield* runMaintenanceSweep({});
          assert.equal(first.jobsEnqueued, 1);
          const digestFirst = yield* getProjectDigest({
            includePending: true,
            includeSeen: true,
            repo,
          });
          assert.deepEqual(digestFirst.projects[0]?.pending?.[0]?.batchRefs, [
            { headRefOid: "sha-60", number: 60 },
            { headRefOid: "sha-61", number: 61 },
          ]);

          // PR #60 closes and PR #137 opens while the batch is still queued (unclaimed).
          snapshotRef.current = makeSnapshot(repo, [
            makeRenovatePr({
              checksState: "FAILURE",
              headRefName: "renovate/major-61",
              headRefOid: "sha-61",
              number: 61,
              title: "chore(deps): update dependency bar to v3",
            }),
            makeRenovatePr({
              checksState: "FAILURE",
              headRefName: "renovate/major-137",
              headRefOid: "sha-137",
              number: 137,
              title: "chore(deps): update devdependency @nuxt/devtools to v4",
            }),
          ]);

          const second = yield* runMaintenanceSweep({});
          assert.equal(second.jobsEnqueued, 1);

          const digestUpdated = yield* getProjectDigest({
            includePending: true,
            includeSeen: true,
            repo,
          });
          assert.equal(digestUpdated.projects[0]?.pending?.length, 1);
          assert.deepEqual(digestUpdated.projects[0]?.pending?.[0]?.batchRefs, [
            { headRefOid: "sha-61", number: 61 },
            { headRefOid: "sha-137", number: 137 },
          ]);
          assert.equal(digestUpdated.projects[0]?.shipped.length, 0);

          // All blocked Renovate PRs clear while the refreshed batch is still queued.
          snapshotRef.current = makeSnapshot(repo, []);
          const third = yield* runMaintenanceSweep({});
          assert.equal(third.jobsEnqueued, 0);

          const digestCleared = yield* getProjectDigest({
            includePending: true,
            includeSeen: true,
            repo,
          });
          assert.equal(digestCleared.projects.length, 0);
        }).pipe(Effect.provide(layer));
      } finally {
        db.close();
      }
    })
);
