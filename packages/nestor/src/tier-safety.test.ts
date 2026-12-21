import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";

import { Effect, Layer } from "effect";

import { testEffect } from "../../../features/support/vitest-adapter.ts";
import { DecisionClassifier } from "./classifier.ts";
import type { GitHubRepoSnapshot } from "./github.ts";
import { GitHubClient } from "./github.ts";
import {
  collectPortfolioMetrics,
  unconfiguredRegistryMetricsLayer,
} from "./metrics.ts";
import {
  deterministicTokenGeneratorLayer,
  noopAlarmSchedulerLayer,
} from "./queue.ts";
import { unconfiguredPackageVersionCheckerLayer } from "./release-verify.ts";
import { NestorStore, nodeSqliteStoreLayer } from "./store.ts";
import { listRepoInventory, runMaintenanceSweep } from "./sweep.ts";
import { emptyWorkspaceFileFetcherLayer } from "./workspace-discovery.ts";

function makeBaseSnapshot(overrides: {
  readonly isArchived?: boolean;
  readonly issues?: GitHubRepoSnapshot["issues"];
  readonly pullRequests?: GitHubRepoSnapshot["pullRequests"];
  readonly repo: string;
}): GitHubRepoSnapshot {
  return {
    defaultBranch: "main",
    files: {
      nestorSkillText: null,
      agentsMdText: null,
      cargoTomlText: null,
      ciWorkflowText: null,
      hasSkillsDir: false,
      jsrJsonText: null,
      kazixConfigText: null,
      kazixPklText: null,
      moonWorkspaceText: null,
      oxfmtConfigText: null,
      oxlintConfigText: null,
      packageJsonText: JSON.stringify({ name: "demo", private: true }),
      pnpmWorkspaceText: null,
      pyprojectText: null,
      readmeText: "# demo",
      releaseWorkflowText: null,
      renovateConfigText: null,
      skillNames: [],
    },
    isArchived: overrides.isArchived ?? false,
    issues: overrides.issues ?? [],
    latestRelease: null,
    mergedPullRequests: [],
    openIssuesCount: overrides.issues?.length ?? 0,
    openPrsCount: overrides.pullRequests?.length ?? 0,
    pullRequests: overrides.pullRequests ?? [],
    repo: overrides.repo,
    stars: 50,
  };
}

testEffect(
  "tier safety: unmaintained and derived archived repos collect passive metrics with zero GitHub writes while wip repos block release auto-merge and gate issue dispatch",
  () =>
    Effect.gen(function* () {
      const db = new DatabaseSync(":memory:");
      let writeCalls = 0;

      const releasePr = {
        additions: 10,
        authorAssociation: "NONE",
        authorLogin: "app/kazix-app",
        autoMergeEnabled: false,
        baseRefName: "main",
        body: "Release",
        changedFiles: 2,
        checkContexts: [],
        checksState: "SUCCESS" as const,
        createdAt: "2026-12-09T00:00:00Z",
        deletions: 2,
        files: ["package.json", "CHANGELOG.md"],
        hasUnresolvedReviewThreads: false,
        headRefName: "kazix-release/main",
        headRefOid: "relsha1",
        id: "PR_rel_1",
        isCrossRepository: false,
        isDraft: false,
        labels: [],
        mergeStateStatus: "CLEAN",
        mergeable: "MERGEABLE",
        number: 7,
        title: "Release 0.1.0",
        updatedAt: "2026-12-09T01:00:00Z",
      };

      const ownerIssue = {
        authorAssociation: "OWNER",
        authorLogin: "Hebilicious",
        body: "Implement feature",
        createdAt: "2026-12-09T00:00:00Z",
        labels: ["enhancement"],
        number: 3,
        title: "Add feature",
        updatedAt: "2026-12-09T00:00:00Z",
      };

      const snapshots = new Map<string, GitHubRepoSnapshot>([
        [
          "Hebilicious/nuxtpress",
          makeBaseSnapshot({
            issues: [ownerIssue],
            pullRequests: [releasePr],
            repo: "Hebilicious/nuxtpress",
          }),
        ],
        [
          "Hebilicious/authjs-nuxt",
          makeBaseSnapshot({
            isArchived: true,
            issues: [ownerIssue],
            pullRequests: [releasePr],
            repo: "Hebilicious/authjs-nuxt",
          }),
        ],
        [
          "Hebilicious/shelfkit",
          makeBaseSnapshot({
            issues: [ownerIssue],
            pullRequests: [releasePr],
            repo: "Hebilicious/shelfkit",
          }),
        ],
      ]);

      const layer = Layer.mergeAll(
        nodeSqliteStoreLayer(db),
        noopAlarmSchedulerLayer,
        deterministicTokenGeneratorLayer("tier-safety"),
        Layer.succeed(
          GitHubClient,
          GitHubClient.of({
            addIssueComment: () =>
              Effect.sync(() => {
                writeCalls += 1;
                return { id: 1, url: "https://github.com/test/comment/1" };
              }),
            addLabels: (input) =>
              Effect.sync(() => {
                writeCalls += 1;
                return [...input.labels];
              }),
            enablePullRequestAutoMerge: (input) =>
              Effect.sync(() => {
                writeCalls += 1;
                return {
                  enabledAt: "2026-12-09T00:00:00Z",
                  mergeMethod: "SQUASH",
                  number: 7,
                  pullRequestId: input.pullRequestId,
                };
              }),
            fetchRepoReleases: () =>
              Effect.succeed({ releaseCount: 0, totalAssetDownloads: 0 }),
            fetchRepoSnapshots: (repos) =>
              Effect.sync(() =>
                repos
                  .map((repo) => snapshots.get(repo))
                  .filter(
                    (snapshot): snapshot is GitHubRepoSnapshot =>
                      snapshot !== undefined
                  )
              ),
            fetchRepoTraffic: () => Effect.succeed({ clones: [], views: [] }),
          })
        ),
        Layer.succeed(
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
            classifyPr: () =>
              Effect.succeed({
                breakingChange: false,
                category: "release",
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
        ),
        unconfiguredPackageVersionCheckerLayer,
        emptyWorkspaceFileFetcherLayer,
        unconfiguredRegistryMetricsLayer
      );

      try {
        yield* Effect.gen(function* () {
          const store = yield* NestorStore;
          yield* store.withSyncTx((tx) => {
            tx.upsertRuntimeConfig({
              key: "automerge",
              updatedAt: "2026-12-09T00:00:00Z",
              value: { minConfidence: 0.9, mode: "live" },
            });
            tx.upsertRepoPolicy({
              blueprint: "ts-lib",
              docsRepo: null,
              enabled: true,
              overrides: {},
              readmeTemplate: null,
              repo: "Hebilicious/nuxtpress",
              tier: "unmaintained",
              updatedAt: "2026-12-09T00:00:00Z",
            });
            tx.upsertRepoPolicy({
              blueprint: null,
              docsRepo: null,
              enabled: false,
              overrides: {},
              readmeTemplate: null,
              repo: "Hebilicious/authjs-nuxt",
              tier: "unmaintained",
              updatedAt: "2026-12-09T00:00:00Z",
            });
            tx.upsertRepoPolicy({
              blueprint: "heb-stack",
              docsRepo: null,
              enabled: true,
              overrides: {},
              readmeTemplate: null,
              repo: "Hebilicious/shelfkit",
              tier: "wip",
              updatedAt: "2026-12-09T00:00:00Z",
            });
          });

          const collected = yield* collectPortfolioMetrics({
            snapshotDate: "2026-12-09",
          });
          assert.equal(collected.collectedRepos, 3);
          assert.equal(writeCalls, 0);

          const sweepResult = yield* runMaintenanceSweep({});
          assert.equal(writeCalls, 0);
          assert.equal(sweepResult.automerged, 0);
          assert.equal(sweepResult.needsReview, 1);

          const ledgerAfterWip = yield* store.withSyncTx((tx) =>
            tx.listLedgerJobs()
          );
          assert.equal(
            ledgerAfterWip.some(
              (job) =>
                job.repo === "Hebilicious/nuxtpress" ||
                job.repo === "Hebilicious/authjs-nuxt"
            ),
            false
          );
          assert.equal(
            ledgerAfterWip.some(
              (job) =>
                job.repo === "Hebilicious/shelfkit" && job.kind === "issue"
            ),
            false
          );
          assert.equal(
            ledgerAfterWip.some(
              (job) =>
                job.repo === "Hebilicious/shelfkit" &&
                job.kind === "release" &&
                job.status === "needs_review" &&
                (job.summary ?? "").includes("WIP tier disables release")
            ),
            true
          );

          // Opting wip repo into dispatchIssues enables owner issue job queueing.
          yield* store.withSyncTx((tx) => {
            tx.upsertRepoPolicy({
              blueprint: "heb-stack",
              docsRepo: null,
              enabled: true,
              overrides: { dispatchIssues: true },
              readmeTemplate: null,
              repo: "Hebilicious/shelfkit",
              tier: "wip",
              updatedAt: "2026-12-09T02:00:00Z",
            });
          });

          yield* runMaintenanceSweep({});
          assert.equal(writeCalls, 0);
          const ledgerAfterOptIn = yield* store.withSyncTx((tx) =>
            tx.listLedgerJobs()
          );
          assert.equal(
            ledgerAfterOptIn.some(
              (job) =>
                job.repo === "Hebilicious/shelfkit" && job.kind === "issue"
            ),
            true
          );
        }).pipe(Effect.provide(layer));
      } finally {
        db.close();
      }
    })
);

testEffect(
  "Copybara upstreamSource mirrors never auto-merge or enqueue direct-mirror jobs and surface upstreamSource in inventory",
  () =>
    Effect.gen(function* () {
      const db = new DatabaseSync(":memory:");
      let writeCalls = 0;

      const mirrorRepo = "Hebilicious/xiaomi-aircon";
      const baseMirrorSnapshot = makeBaseSnapshot({
        issues: [
          {
            authorAssociation: "OWNER",
            authorLogin: "Hebilicious",
            body: "Owner issue that would normally dispatch on an active repo",
            createdAt: "2026-12-21T00:00:00Z",
            labels: ["bug"],
            number: 10,
            title: "Fix LAN reconnect",
            updatedAt: "2026-12-21T00:00:00Z",
          },
        ],
        pullRequests: [
          {
            additions: 4,
            authorAssociation: "NONE",
            authorLogin: "renovate[bot]",
            autoMergeEnabled: false,
            baseRefName: "main",
            body: "Vulnerability alert update",
            changedFiles: 1,
            checkContexts: [],
            checksState: "SUCCESS",
            createdAt: "2026-12-21T00:00:00Z",
            deletions: 4,
            files: ["Cargo.lock"],
            hasUnresolvedReviewThreads: false,
            headRefName: "renovate/crate-tokio-vulnerability",
            headRefOid: "sec-sha-1",
            id: "PR_mirror_sec",
            isCrossRepository: false,
            isDraft: false,
            labels: ["security"],
            mergeStateStatus: "CLEAN",
            mergeable: "MERGEABLE",
            number: 4,
            title: "chore(deps): update rust crate tokio [security]",
            updatedAt: "2026-12-21T00:00:00Z",
          },
          {
            additions: 10,
            authorAssociation: "NONE",
            authorLogin: "renovate[bot]",
            autoMergeEnabled: false,
            baseRefName: "main",
            body: "Major crate update",
            changedFiles: 2,
            checkContexts: [],
            checksState: "FAILURE",
            createdAt: "2026-12-21T00:00:00Z",
            deletions: 5,
            files: ["Cargo.toml", "Cargo.lock"],
            hasUnresolvedReviewThreads: false,
            headRefName: "renovate/rmcp-3.x",
            headRefOid: "ren-fail-3",
            id: "PR_mirror_ren_fail",
            isCrossRepository: false,
            isDraft: false,
            labels: [],
            mergeStateStatus: "DIRTY",
            mergeable: "CONFLICTING",
            number: 5,
            title: "chore(deps): update rust crate rmcp to v3",
            updatedAt: "2026-12-21T00:00:00Z",
          },
          {
            additions: 12,
            authorAssociation: "NONE",
            authorLogin: "app/kazix-app",
            autoMergeEnabled: false,
            baseRefName: "main",
            body: "Release 0.1.2",
            changedFiles: 2,
            checkContexts: [],
            checksState: "SUCCESS",
            createdAt: "2026-12-21T00:00:00Z",
            deletions: 2,
            files: ["crates/aircon/Cargo.toml", "Cargo.lock"],
            hasUnresolvedReviewThreads: false,
            headRefName: "kazix-release/main",
            headRefOid: "rel-sha-2",
            id: "PR_mirror_rel",
            isCrossRepository: false,
            isDraft: false,
            labels: [],
            mergeStateStatus: "CLEAN",
            mergeable: "MERGEABLE",
            number: 6,
            title: "Release aircon 0.1.2",
            updatedAt: "2026-12-21T00:00:00Z",
          },
        ],
        repo: mirrorRepo,
      });
      const snapshots = new Map<string, GitHubRepoSnapshot>([
        [
          mirrorRepo,
          {
            ...baseMirrorSnapshot,
            mergedPullRequests: [
              {
                body: "Adds CLI flag",
                files: ["crates/aircon/src/main.rs"],
                mergeCommitOid: "merged-sha-99",
                mergedAt: "2026-12-21T00:00:00Z",
                number: 9,
                title: "feat: add new CLI flag",
              },
            ],
          },
        ],
      ]);

      const githubLayer = Layer.succeed(
        GitHubClient,
        GitHubClient.of({
          addIssueComment: () => {
            writeCalls += 1;
            return Effect.die("Unexpected comment on Copybara mirror");
          },
          addLabels: () => {
            writeCalls += 1;
            return Effect.die("Unexpected label write on Copybara mirror");
          },
          enablePullRequestAutoMerge: () => {
            writeCalls += 1;
            return Effect.die("Unexpected auto-merge on Copybara mirror");
          },
          fetchRepoReleases: () =>
            Effect.succeed({ releaseCount: 0, totalAssetDownloads: 0 }),
          fetchRepoSnapshots: (repos) =>
            Effect.succeed(
              repos
                .map((repo) => snapshots.get(repo))
                .filter(
                  (entry): entry is GitHubRepoSnapshot => entry !== undefined
                )
            ),
          fetchRepoTraffic: () => Effect.succeed({ clones: [], views: [] }),
        })
      );

      const classifierLayer = Layer.succeed(
        DecisionClassifier,
        DecisionClassifier.of({
          classifyDocsImpact: () =>
            Effect.die("Unexpected docs classifier on Copybara mirror"),
          classifyPr: () =>
            Effect.die("Unexpected PR classifier on Copybara mirror"),
          triageIssue: () =>
            Effect.die("Unexpected issue triage on Copybara mirror"),
        })
      );

      const layer = Layer.mergeAll(
        nodeSqliteStoreLayer(db),
        githubLayer,
        classifierLayer,
        unconfiguredPackageVersionCheckerLayer,
        unconfiguredRegistryMetricsLayer,
        emptyWorkspaceFileFetcherLayer,
        deterministicTokenGeneratorLayer("mirror"),
        noopAlarmSchedulerLayer
      );

      try {
        yield* Effect.gen(function* () {
          const store = yield* NestorStore;
          yield* store.withSyncTx((tx) => {
            tx.upsertRuntimeConfig({
              key: "automerge",
              updatedAt: "2026-12-21T00:00:00Z",
              value: { minConfidence: 0.8, mode: "live" },
            });
            tx.upsertRepoPolicy({
              blueprint: "rust-cli",
              docsRepo: "Hebilicious/xiaomi-aircon-docs",
              enabled: true,
              overrides: {
                upstreamSource: {
                  kind: "copybara",
                  path: "aircon",
                  publishSkill: ".agents/skills/publish/SKILL.md",
                  repo: "Hebilicious/house",
                },
              },
              readmeTemplate: null,
              repo: mirrorRepo,
              tier: "active",
              updatedAt: "2026-12-21T00:00:00Z",
            });
          });

          const inventory = yield* listRepoInventory({ enabledOnly: true });
          assert.deepEqual(inventory.items[0]?.upstreamSource, {
            kind: "copybara",
            path: "aircon",
            publishSkill: ".agents/skills/publish/SKILL.md",
            repo: "Hebilicious/house",
          });

          const sweep = yield* runMaintenanceSweep({});
          assert.equal(sweep.sweptRepos, 1);
          assert.equal(sweep.automerged, 0);
          assert.equal(sweep.jobsEnqueued, 0);
          assert.equal(sweep.needsReview, 3);
          assert.equal(writeCalls, 0);

          const ledger = yield* store.withSyncTx((tx) => tx.listLedgerJobs());
          assert.equal(
            ledger.some((row) => row.status === "queued"),
            false
          );
          for (const row of ledger) {
            assert.equal(row.status, "needs_review");
            assert.match(row.summary ?? "", /Hebilicious\/house.*aircon\//u);
          }
        }).pipe(Effect.provide(layer));
      } finally {
        db.close();
      }
    })
);
