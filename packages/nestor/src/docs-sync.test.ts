import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";

import { Effect, Layer } from "effect";

import { nestorSkillText } from "../../../features/support/nestor-skill.ts";
import { testEffect } from "../../../features/support/vitest-adapter.ts";
import { evaluatePullRequestPolicy } from "./automerge-policy.ts";
import { DecisionClassifier } from "./classifier.ts";
import type { DerivedTier } from "./contracts.ts";
import { getProjectDigest } from "./digest.ts";
import {
  buildDocsSyncIdempotencyKey,
  hasPassingVaporPressBuildCheck,
  isDocsFilePath,
  isDocsOnlyPr,
  isVaporPressSitePath,
} from "./docs-sync.ts";
import type { GitHubPullRequestSummary, GitHubRepoSnapshot } from "./github.ts";
import { GitHubClient } from "./github.ts";
import { unconfiguredRegistryMetricsLayer } from "./metrics.ts";
import {
  deterministicTokenGeneratorLayer,
  noopAlarmSchedulerLayer,
} from "./queue.ts";
import { unconfiguredPackageVersionCheckerLayer } from "./release-verify.ts";
import { NestorStore, nodeSqliteStoreLayer } from "./store.ts";
import { runMaintenanceSweep } from "./sweep.ts";
import {
  AGENTS_CORE_MARKER,
  CANONICAL_SKILLS,
  endMarkerTag,
  startMarkerTag,
  updateReadmeMarkedSections,
} from "./templates.ts";
import { emptyWorkspaceFileFetcherLayer } from "./workspace-discovery.ts";

function makeDocsTestSnapshot(
  repo: string,
  overrides: {
    readonly isArchived?: boolean;
    readonly mergedPullRequests?: GitHubRepoSnapshot["mergedPullRequests"];
  } = {}
): GitHubRepoSnapshot {
  return {
    defaultBranch: "main",
    files: {
      nestorSkillText,
      agentsMdText: `# AGENTS\n[Nestor](.agents/skills/nestor/SKILL.md)\n\n${startMarkerTag(AGENTS_CORE_MARKER)}\ncore\n${endMarkerTag(AGENTS_CORE_MARKER)}\n`,
      cargoTomlText: null,
      ciWorkflowText:
        "uses: actions/checkout@0123456789abcdef0123456789abcdef01234567",
      hasSkillsDir: true,
      jsrJsonText: null,
      kazixConfigText: null,
      kazixPklText: 'name = "repo"\n',
      moonWorkspaceText: "projects: []",
      oxfmtConfigText: "{}",
      oxlintConfigText: "{}",
      packageJsonText: JSON.stringify({ name: "demo", private: true }),
      pnpmWorkspaceText: "packages:\n  - packages/*",
      pyprojectText: null,
      readmeText: updateReadmeMarkedSections(
        "# Demo",
        {
          badges: "ok",
          docs: "ok",
          install: "ok",
          license: "ok",
        },
        { appendMissing: true }
      ),
      releaseWorkflowText: "uses: Hebilicious/kazix@v1",
      renovateConfigText: '{"extends": ["github>Hebilicious/renovate-config"]}',
      skillNames: ["nestor", ...CANONICAL_SKILLS],
    },
    isArchived: overrides.isArchived ?? false,
    issues: [],
    latestRelease: null,
    mergedPullRequests: overrides.mergedPullRequests ?? [],
    openIssuesCount: 0,
    openPrsCount: 0,
    pullRequests: [],
    repo,
    stars: 30,
  };
}

function makeDocsPr(
  overrides: Partial<GitHubPullRequestSummary> = {}
): GitHubPullRequestSummary {
  return {
    additions: 24,
    authorAssociation: "OWNER",
    authorLogin: "Hebilicious",
    autoMergeEnabled: false,
    baseRefName: "main",
    body: "Updates VaporPress site docs",
    changedFiles: 2,
    checkContexts: [],
    checksState: "SUCCESS",
    createdAt: "2026-12-09T00:00:00Z",
    deletions: 4,
    files: ["docs/getting-started.md", "vaporpress.config.ts"],
    hasUnresolvedReviewThreads: false,
    headRefName: "nestor/docs-vaporpress-sync",
    headRefOid: "docshead123",
    diff: {
      head: "docshead123",
      files: ["docs/getting-started.md"],
      additions: 1,
      deletions: 0,
      patch: "+guide",
    },
    id: "PR_docs_1",
    isCrossRepository: false,
    isDraft: false,
    labels: ["docs"],
    mergeStateStatus: "CLEAN",
    mergeable: "MERGEABLE",
    number: 55,
    title: "docs: update vaporpress configuration guide",
    updatedAt: "2026-12-09T01:00:00Z",
    ...overrides,
  };
}

testEffect(
  "docs-sync helpers and automerge-policy gate docs PRs on a passing VaporPress site build check",
  () =>
    Effect.sync(() => {
      assert.equal(isDocsFilePath("docs/guide.md"), true);
      assert.equal(isDocsFilePath("apps/docs/pages/index.mdx"), true);
      assert.equal(isDocsFilePath("vaporpress.config.ts"), true);
      assert.equal(isDocsFilePath("README.md"), true);
      assert.equal(isDocsFilePath(".agents/skills/nestor/SKILL.md"), false);
      assert.equal(isDocsFilePath("AGENTS.md"), false);
      assert.equal(isDocsFilePath(".claude/skills"), false);
      assert.equal(isDocsFilePath("src/runtime.ts"), false);
      assert.equal(isVaporPressSitePath("docs/guide.md"), true);
      assert.equal(isVaporPressSitePath("vaporpress.config.ts"), true);
      assert.equal(isVaporPressSitePath("README.md"), false);
      assert.equal(
        isDocsOnlyPr(["docs/guide.md", "README.md", "vaporpress.config.ts"]),
        true
      );
      assert.equal(isDocsOnlyPr(["docs/guide.md", "src/index.ts"]), false);
      assert.equal(
        isDocsOnlyPr([".agents/skills/nestor/SKILL.md", "AGENTS.md"]),
        false
      );

      const agentSkillPr = makeDocsPr({
        checkContexts: [
          { conclusion: "SUCCESS", name: "verify", state: "COMPLETED" },
        ],
        diff: {
          additions: 10,
          deletions: 0,
          files: [".agents/skills/nestor/SKILL.md", "AGENTS.md"],
          head: "docshead123",
          patch: "+skill",
        },
        files: [".agents/skills/nestor/SKILL.md", "AGENTS.md"],
        labels: [],
        title:
          "docs: install the Nestor maintenance skill and link it from the agent guide",
      });
      const agentSkillOutcome = evaluatePullRequestPolicy(agentSkillPr, {
        crossModelReviewApproved: true,
        requiresVaporPressBuildCheck: false,
      });
      assert.equal(agentSkillOutcome.kind, "pr");
      assert.equal(agentSkillOutcome.outcome, "classify");

      const nonVaporPressReadmePr = makeDocsPr({
        checkContexts: [
          { conclusion: "SUCCESS", name: "verify", state: "COMPLETED" },
        ],
        diff: {
          additions: 2,
          deletions: 1,
          files: ["README.md"],
          head: "docshead123",
          patch: "+readme",
        },
        files: ["README.md"],
        labels: [],
        title: "docs: clarify install instructions",
      });
      const nonVaporPressReadmeOutcome = evaluatePullRequestPolicy(
        nonVaporPressReadmePr,
        {
          crossModelReviewApproved: true,
          requiresVaporPressBuildCheck: false,
        }
      );
      assert.equal(nonVaporPressReadmeOutcome.kind, "pr");
      assert.equal(nonVaporPressReadmeOutcome.outcome, "classify");

      const docsRepoReadmeBlocked = evaluatePullRequestPolicy(
        nonVaporPressReadmePr,
        {
          crossModelReviewApproved: true,
          requiresVaporPressBuildCheck: true,
        }
      );
      assert.equal(docsRepoReadmeBlocked.kind, "pr");
      assert.equal(docsRepoReadmeBlocked.outcome, "needs_review");

      const withoutCheck = makeDocsPr({ checkContexts: [] });
      assert.equal(hasPassingVaporPressBuildCheck(withoutCheck), false);
      const blocked = evaluatePullRequestPolicy(withoutCheck, {
        crossModelReviewApproved: true,
      });
      assert.equal(blocked.kind, "pr");
      assert.equal(blocked.outcome, "needs_review");

      const failingVaporPress = makeDocsPr({
        checkContexts: [
          {
            conclusion: "FAILURE",
            name: "vaporpress-site-build",
            state: "COMPLETED",
          },
        ],
      });
      assert.equal(hasPassingVaporPressBuildCheck(failingVaporPress), false);

      const passingVaporPress = makeDocsPr({
        checkContexts: [
          {
            conclusion: "SUCCESS",
            name: "ci / vaporpress-build",
            state: "COMPLETED",
          },
        ],
      });
      assert.equal(hasPassingVaporPressBuildCheck(passingVaporPress), true);
      const approved = evaluatePullRequestPolicy(passingVaporPress, {
        crossModelReviewApproved: true,
      });
      assert.equal(approved.kind, "pr");
      assert.equal(approved.outcome, "classify");
    })
);

testEffect(
  "event-driven docs sync enqueues kind=docs on active repos, caches negative checks off-digest, and skips non-active tiers",
  () =>
    Effect.gen(function* () {
      const db = new DatabaseSync(":memory:");
      const docsImpactCalls: number[] = [];

      const snapshots = new Map<string, GitHubRepoSnapshot>([
        [
          "Hebilicious/acidcat",
          makeDocsTestSnapshot("Hebilicious/acidcat", {
            mergedPullRequests: [
              {
                body: "Adds capability routing API",
                files: ["packages/core/src/catalog.ts"],
                mergeCommitOid: "merge-impact-10",
                mergedAt: "2026-12-09T01:00:00Z",
                number: 10,
                title: "feat: new catalog method",
              },
              {
                body: "Internal refactor",
                files: ["packages/core/src/internal.ts"],
                mergeCommitOid: "merge-noop-11",
                mergedAt: "2026-12-09T01:10:00Z",
                number: 11,
                title: "refactor: simplify helper",
              },
              {
                body: "Updates getting started docs directly",
                files: ["packages/core/src/helper.ts", "docs/guide.md"],
                mergeCommitOid: "merge-hasdocs-12",
                mergedAt: "2026-12-09T01:20:00Z",
                number: 12,
                title: "feat: document new helper",
              },
            ],
          }),
        ],
        [
          "Hebilicious/cssforge",
          makeDocsTestSnapshot("Hebilicious/cssforge", {
            mergedPullRequests: [
              {
                body: "Adds token helper",
                files: ["src/tokens.ts"],
                mergeCommitOid: "merge-ext-20",
                mergedAt: "2026-12-09T02:00:00Z",
                number: 20,
                title: "feat: color scale tokens",
              },
            ],
          }),
        ],
        [
          "Hebilicious/shelfkit",
          makeDocsTestSnapshot("Hebilicious/shelfkit", {
            mergedPullRequests: [
              {
                body: "WIP PR",
                files: ["src/main.ts"],
                mergeCommitOid: "merge-wip-30",
                mergedAt: "2026-12-09T03:00:00Z",
                number: 30,
                title: "feat: wip change",
              },
            ],
          }),
        ],
        [
          "Hebilicious/vue-query-nuxt",
          makeDocsTestSnapshot("Hebilicious/vue-query-nuxt", {
            mergedPullRequests: [
              {
                body: "Maint PR",
                files: ["src/module.ts"],
                mergeCommitOid: "merge-maint-40",
                mergedAt: "2026-12-09T03:00:00Z",
                number: 40,
                title: "fix: maint change",
              },
            ],
          }),
        ],
        [
          "Hebilicious/nuxtpress",
          makeDocsTestSnapshot("Hebilicious/nuxtpress", {
            mergedPullRequests: [
              {
                body: "Unmaint PR",
                files: ["src/index.ts"],
                mergeCommitOid: "merge-unmaint-50",
                mergedAt: "2026-12-09T03:00:00Z",
                number: 50,
                title: "fix: stale",
              },
            ],
          }),
        ],
      ]);

      const storeLayer = nodeSqliteStoreLayer(db);
      const layer = Layer.mergeAll(
        storeLayer,
        noopAlarmSchedulerLayer,
        deterministicTokenGeneratorLayer("docs-test"),
        Layer.succeed(
          GitHubClient,
          GitHubClient.of({
            addIssueComment: () =>
              Effect.succeed({
                id: 1,
                url: "https://github.com/test/comment/1",
              }),
            addLabels: (input) => Effect.succeed([...input.labels]),
            enablePullRequestAutoMerge: () =>
              Effect.succeed({
                enabledAt: "2026-12-09T00:00:00Z",
                mergeMethod: "SQUASH",
                number: 1,
                pullRequestId: "PR_1",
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
            classifyDocsImpact: (input) =>
              Effect.sync(() => {
                docsImpactCalls.push(input.mergedPrNumber);
                return {
                  affectedArea:
                    input.mergedPrNumber === 11 ? null : "api-reference",
                  confidence: 0.94,
                  docsImpact: input.mergedPrNumber !== 11,
                  modelUsed: "clef-test",
                  provider: "clef",
                };
              }),
            classifyPr: () =>
              Effect.succeed({
                breakingChange: false,
                category: "docs",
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
          const entries: readonly {
            readonly docsRepo: string | null;
            readonly repo: string;
            readonly tier: Exclude<DerivedTier, "archived">;
          }[] = [
            { docsRepo: null, repo: "Hebilicious/acidcat", tier: "active" },
            {
              docsRepo: "Hebilicious/hebilicious-docs",
              repo: "Hebilicious/cssforge",
              tier: "active",
            },
            { docsRepo: null, repo: "Hebilicious/shelfkit", tier: "wip" },
            {
              docsRepo: null,
              repo: "Hebilicious/vue-query-nuxt",
              tier: "maintenance",
            },
            {
              docsRepo: null,
              repo: "Hebilicious/nuxtpress",
              tier: "unmaintained",
            },
          ];

          yield* store.withSyncTx((tx) => {
            for (const entry of entries) {
              tx.upsertRepoPolicy({
                blueprint: "heb-stack",
                docsRepo: entry.docsRepo,
                enabled: true,
                overrides: {},
                readmeTemplate: null,
                repo: entry.repo,
                tier: entry.tier,
                updatedAt: "2026-12-09T00:00:00Z",
              });
            }
          });

          const firstSweep = yield* runMaintenanceSweep({});
          assert.equal(firstSweep.jobsEnqueued, 2);
          assert.deepEqual(
            docsImpactCalls.toSorted((left, right) => left - right),
            [10, 11, 20]
          );

          const jobs = yield* store.withSyncTx((tx) => tx.listLedgerJobs());
          const queuedDocs = jobs.filter(
            (job) => job.kind === "docs" && job.status === "queued"
          );
          assert.equal(queuedDocs.length, 2);
          assert.equal(
            queuedDocs.some(
              (job) =>
                job.repo === "Hebilicious/acidcat" &&
                job.idempotencyKey ===
                  buildDocsSyncIdempotencyKey(
                    "Hebilicious/acidcat",
                    "Hebilicious/acidcat",
                    10,
                    "merge-impact-10"
                  )
            ),
            true
          );
          assert.equal(
            queuedDocs.some(
              (job) =>
                job.repo === "Hebilicious/hebilicious-docs" &&
                job.idempotencyKey ===
                  buildDocsSyncIdempotencyKey(
                    "Hebilicious/hebilicious-docs",
                    "Hebilicious/cssforge",
                    20,
                    "merge-ext-20"
                  )
            ),
            true
          );

          // Internal negative docs-check row must stay hidden from human digest.
          const digest = yield* getProjectDigest({ includeSeen: true });
          assert.equal(digest.totalItems, 0);
          const briefing = yield* getProjectDigest({
            includeSeen: true,
            includePending: true,
          });
          assert.equal(briefing.totalItems, 2);
          assert.deepEqual(
            briefing.projects
              .flatMap((group) => group.pending?.map((item) => item.id) ?? [])
              .toSorted(),
            queuedDocs.map((job) => job.id).toSorted()
          );

          // Repeat sweep uses cached docs-check rows and makes zero extra Clef calls.
          const secondSweep = yield* runMaintenanceSweep({});
          assert.equal(secondSweep.jobsEnqueued, 0);
          assert.equal(docsImpactCalls.length, 3);
        }).pipe(Effect.provide(layer));
      } finally {
        db.close();
      }
    })
);

testEffect(
  "sweep retires closed, superseded, and replaced legacy docs PR observations while preserving current PRs, issues, active jobs, docs-sync/check rows, and truncated snapshots",
  () =>
    Effect.gen(function* () {
      const db = new DatabaseSync(":memory:");
      try {
        const repo = "Hebilicious/vue-query-nuxt";
        const openPr = makeDocsPr({
          headRefOid: "head-current-200",
          number: 200,
          files: ["src/index.ts"],
          labels: [],
          title: "feat: keep open PR",
        });
        const openDocsPr = makeDocsPr({
          checkContexts: [],
          headRefOid: "head-docs-201",
          number: 201,
          files: ["docs/guide.md"],
          labels: ["docs"],
          title: "docs: update guide",
        });
        const ownerFeatureDraftPr = makeDocsPr({
          headRefName: "feat/owner-draft",
          headRefOid: "head-owner-205",
          isDraft: true,
          labels: [],
          number: 205,
          files: ["src/feature.ts"],
          title: "feat: owner personal draft",
        });
        let snapshot: GitHubRepoSnapshot = {
          ...makeDocsTestSnapshot(repo),
          openPrsCount: 3,
          pullRequests: [openPr, openDocsPr, ownerFeatureDraftPr],
        };
        const githubLayer = Layer.succeed(
          GitHubClient,
          GitHubClient.of({
            addIssueComment: () => Effect.die("Unexpected comment"),
            addLabels: () => Effect.die("Unexpected labels"),
            enablePullRequestAutoMerge: () =>
              Effect.die("Unexpected automerge"),
            fetchRepoReleases: () =>
              Effect.succeed({ releaseCount: 0, totalAssetDownloads: 0 }),
            fetchRepoSnapshots: () => Effect.sync(() => [snapshot]),
            fetchRepoTraffic: () => Effect.succeed({ clones: [], views: [] }),
          })
        );
        const classifierLayer = Layer.succeed(
          DecisionClassifier,
          DecisionClassifier.of({
            classifyDocsImpact: () => Effect.die("Unexpected docs impact"),
            classifyPr: () => Effect.die("Unexpected classifyPr"),
            triageIssue: () => Effect.die("Unexpected issue triage"),
          })
        );
        const layer = Layer.mergeAll(
          nodeSqliteStoreLayer(db),
          githubLayer,
          classifierLayer,
          unconfiguredPackageVersionCheckerLayer,
          unconfiguredRegistryMetricsLayer,
          emptyWorkspaceFileFetcherLayer,
          deterministicTokenGeneratorLayer("retire"),
          noopAlarmSchedulerLayer
        );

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
              updatedAt: "2026-12-20T00:00:00Z",
            });
            const seedRow = (
              id: string,
              idempotencyKey: string,
              kind: "pr" | "docs" | "issue" | "skills",
              refNumber: number,
              headSha: string,
              summary: string,
              status:
                | "needs_review"
                | "queued"
                | "running"
                | "done" = "needs_review",
              digestSeenAt: string | null = null
            ) => {
              tx.enqueueLedgerJob({
                attempts: 0,
                claimToken: null,
                claimedUntil: null,
                classifierJson: null,
                createdAt: "2026-12-13T00:00:00Z",
                digestSeenAt,
                headSha,
                id,
                idempotencyKey,
                implFamily: null,
                implModel: null,
                kind,
                orchestrator: null,
                orchestratorRef: null,
                refNumber,
                repo,
                reviewFamily: null,
                reviewModel: null,
                round: 1,
                shadowDecision: null,
                status,
                summary,
                updatedAt: "2026-12-13T00:00:00Z",
              });
            };
            seedRow(
              "job-legacy-docs-closed",
              `${repo}:docs:135:old-sha`,
              "docs",
              135,
              "old-sha",
              "PR #135 (agent): Docs PR requires a passing VaporPress site build check before auto-merge."
            );
            seedRow(
              "job-legacy-docs-open-same-sha",
              `${repo}:docs:201:head-docs-201`,
              "docs",
              201,
              "head-docs-201",
              "PR #201 (agent): Docs PR requires a passing VaporPress site build check before auto-merge."
            );
            seedRow(
              "job-skills-closed",
              `${repo}:skills:135`,
              "skills",
              135,
              "old-sha",
              "Reconciled skills PR #135 at old-sha"
            );
            seedRow(
              "job-pr-superseded",
              `${repo}:pr:200:head-old-200`,
              "pr",
              200,
              "head-old-200",
              "PR #200 (agent): Awaiting completed cross-model review approval before merge."
            );
            seedRow(
              "job-pr-current",
              `${repo}:pr:200:head-current-200`,
              "pr",
              200,
              "head-current-200",
              "PR #200 (agent): Awaiting completed cross-model review approval before merge."
            );
            seedRow(
              "job-active-running",
              `${repo}:skills:active`,
              "skills",
              136,
              "active-sha",
              "Active skills job",
              "running"
            );
            seedRow(
              "job-external-issue",
              `${repo}:issue:112:main`,
              "issue",
              112,
              "main",
              "[external-issue] Issue #112 (@user, NONE): Keep open issue"
            );
            seedRow(
              "job-docs-sync",
              buildDocsSyncIdempotencyKey(repo, repo, 99, "merge-99"),
              "docs",
              99,
              "merge-99",
              `Sync VaporPress docs for ${repo}#99: Shipped feature`
            );
            seedRow(
              "job-docs-check",
              `${repo}:docs-check:98:merge-98`,
              "docs",
              98,
              "docs-check:merge-98",
              "Evaluated merged PR #98 docs impact (false)",
              "done",
              "2026-12-13T00:00:00Z"
            );
            seedRow(
              "job-stale-owner-pr",
              `${repo}:pr:205:head-owner-205`,
              "pr",
              205,
              "head-owner-205",
              "PR #205 (agent): Pull request is still a draft."
            );
          });

          yield* runMaintenanceSweep({});

          const digest = yield* getProjectDigest({
            includePending: true,
            includeSeen: false,
          });
          const remainingReview = digest.projects.flatMap(
            (group) => group.worthReview
          );
          // Legacy open-PR docs row for #201 is retired once its kind='pr' replacement exists (no duplicate).
          assert.equal(
            remainingReview.filter((item) => item.refNumber === 201).length,
            1
          );
          assert.equal(
            remainingReview.find((item) => item.refNumber === 201)?.kind,
            "pr"
          );
          assert.equal(
            remainingReview.some(
              (item) => item.id === "job-legacy-docs-closed"
            ),
            false
          );
          assert.equal(
            remainingReview.some(
              (item) => item.id === "job-legacy-docs-open-same-sha"
            ),
            false
          );
          assert.equal(
            remainingReview.some((item) => item.id === "job-pr-superseded"),
            false
          );
          assert.equal(
            remainingReview.some((item) => item.id === "job-pr-current"),
            true
          );
          assert.equal(
            remainingReview.some(
              (item) =>
                item.id === "job-stale-owner-pr" || item.refNumber === 205
            ),
            false
          );
          assert.equal(
            remainingReview.some((item) => item.id === "job-external-issue"),
            true
          );
          assert.equal(
            remainingReview.some((item) => item.id === "job-docs-sync"),
            true
          );
          const allJobs = yield* store.withSyncTx((tx) => tx.listLedgerJobs());
          assert.equal(
            allJobs.find((row) => row.id === "job-active-running")
              ?.digestSeenAt,
            null
          );
          assert.equal(
            allJobs.find((row) => row.id === "job-docs-check")?.digestSeenAt,
            "2026-12-13T00:00:00Z"
          );

          // Truncated open-PR snapshot (openPrsCount > pullRequests.length) keeps absent PRs untouched
          // while still retiring superseded SHAs for PRs present in the snapshot.
          yield* store.withSyncTx((tx) => {
            tx.enqueueLedgerJob({
              attempts: 0,
              claimToken: null,
              claimedUntil: null,
              classifierJson: null,
              createdAt: "2026-12-20T00:00:00Z",
              digestSeenAt: null,
              headSha: "head-300",
              id: "job-pr-absent-truncated",
              idempotencyKey: `${repo}:pr:300:head-300`,
              implFamily: null,
              implModel: null,
              kind: "pr",
              orchestrator: null,
              orchestratorRef: null,
              refNumber: 300,
              repo,
              reviewFamily: null,
              reviewModel: null,
              round: 1,
              shadowDecision: null,
              status: "needs_review",
              summary: "PR #300 (agent): Open PR beyond first-25 page",
              updatedAt: "2026-12-20T00:00:00Z",
            });
          });
          snapshot = {
            ...snapshot,
            openPrsCount: 30,
            pullRequests: [
              { ...openPr, headRefOid: "head-next-200" },
              openDocsPr,
            ],
          };
          yield* runMaintenanceSweep({});
          const afterTruncated = yield* getProjectDigest({
            includeSeen: false,
          });
          const afterIds = new Set(
            afterTruncated.projects.flatMap((group) =>
              group.worthReview.map((item) => item.id)
            )
          );
          assert.equal(afterIds.has("job-pr-absent-truncated"), true);
          assert.equal(afterIds.has("job-pr-current"), false);
        }).pipe(Effect.provide(layer));
      } finally {
        db.close();
      }
    })
);
