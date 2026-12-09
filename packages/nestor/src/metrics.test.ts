import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";

import { Effect, Layer, Result } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";

import { testEffect } from "../../../features/support/vitest-adapter.ts";
import {
  nestorControlPlaneLayer,
  unconfiguredDecisionClassifierLayer,
} from "./control-plane.ts";
import { GitHubClient } from "./github.ts";
import type { GitHubRepoSnapshot } from "./github.ts";
import { npmDownloadsHttpLayer } from "./metrics.ts";
import {
  deterministicTokenGeneratorLayer,
  noopAlarmSchedulerLayer,
} from "./queue.ts";
import {
  PackageVersionChecker,
  unconfiguredPackageVersionCheckerLayer,
} from "./release-verify.ts";
import { NestorControlPlane } from "./service.ts";
import { NestorStore, nodeSqliteStoreLayer } from "./store.ts";
import {
  WorkspaceFileFetcher,
  discoverWorkspacePackages,
} from "./workspace-discovery.ts";

function emptyFiles(moonWorkspaceText: string | null = null) {
  return {
    agentsMdText: "# AGENTS",
    cargoTomlText: null,
    hasCodeRabbitConfig: true,
    hasSkillsDir: true,
    jsrJsonText: null,
    moonWorkspaceText,
    oxfmtConfigText: "export default {};",
    oxlintConfigText: "export default {};",
    packageJsonText: JSON.stringify({ name: "gommage-root", private: true }),
    pnpmWorkspaceText: "packages:\n  - 'packages/*'\n  - 'apps/*'\n",
    pyprojectText: null,
    readmeText: "# repo",
    releaseWorkflowText: "uses: actions/create-github-app-token",
    renovateConfigText: "{}",
  };
}

testEffect(
  "workspace discovery maps mixed-registry workspaces (Moon/pnpm/npm/Cargo/PyPI/JSR) and skips private workspaces",
  () =>
    Effect.sync(() => {
      const packages = discoverWorkspacePackages({
        manifests: [
          {
            content: "packages:\n  - 'packages/*'\n  - 'apps/*'\n",
            path: "pnpm-workspace.yaml",
          },
          {
            content: JSON.stringify({
              name: "@gommage/core",
              version: "0.1.0",
            }),
            path: "packages/core/package.json",
          },
          {
            content: JSON.stringify({
              name: "@gommage/internal",
              private: true,
              version: "0.1.0",
            }),
            path: "packages/internal/package.json",
          },
          {
            content: JSON.stringify({ name: "@gommage/cli", version: "0.1.0" }),
            path: "apps/cli/package.json",
          },
          {
            content: JSON.stringify({
              name: "@hebilicious/outside-glob",
              version: "0.1.0",
            }),
            path: "examples/ignored/package.json",
          },
          {
            content: JSON.stringify({
              name: "@hebilicious/jsr-pkg",
              version: "0.3.0",
            }),
            path: "packages/jsr-pkg/jsr.json",
          },
          {
            content:
              '[workspace.package]\nversion = "9.9.9"\n[package]\nname = "gommage-native"\nversion = "0.2.1"\n',
            path: "crates/native/Cargo.toml",
          },
          {
            content: '[project]\nname = "py-helper"\nversion = "0.4.0"\n',
            path: "python/py-helper/pyproject.toml",
          },
        ],
        repoFiles: emptyFiles(),
      });

      assert.deepEqual(
        packages.map((entry) => ({
          name: entry.name,
          path: entry.path,
          registry: entry.registry,
          version: entry.version,
        })),
        [
          {
            name: "@gommage/cli",
            path: "apps/cli/package.json",
            registry: "npm",
            version: "0.1.0",
          },
          {
            name: "gommage-native",
            path: "crates/native/Cargo.toml",
            registry: "crates",
            version: "0.2.1",
          },
          {
            name: "@gommage/core",
            path: "packages/core/package.json",
            registry: "npm",
            version: "0.1.0",
          },
          {
            name: "@hebilicious/jsr-pkg",
            path: "packages/jsr-pkg/jsr.json",
            registry: "jsr",
            version: "0.3.0",
          },
          {
            name: "py-helper",
            path: "python/py-helper/pyproject.toml",
            registry: "pypi",
            version: "0.4.0",
          },
        ]
      );
    })
);

testEffect(
  "metrics.collect aggregates multi-package npm downloads idempotently (including archived repos) and metrics.overview queries SQLite with zero live calls",
  () =>
    Effect.gen(function* () {
      const db = new DatabaseSync(":memory:");
      const storeLayer = nodeSqliteStoreLayer(db);
      let liveGitHubCalls = 0;
      let liveNpmCalls = 0;

      const fakeHttpLayer = Layer.succeed(
        HttpClient.HttpClient,
        HttpClient.make((request) => {
          liveNpmCalls += 1;
          const { url } = request;
          let count = 0;
          if (url.includes("last-day/%40gommage%2Fcore")) {
            count = 50;
          } else if (url.includes("last-month/%40gommage%2Fcore")) {
            count = 1200;
          } else if (url.includes("last-day/%40gommage%2Fcli")) {
            count = 20;
          } else if (url.includes("last-month/%40gommage%2Fcli")) {
            count = 520;
          } else if (url.includes("last-day/authjs-nuxt")) {
            count = 45;
          } else if (url.includes("last-month/authjs-nuxt")) {
            count = 1500;
          }
          return Effect.succeed(
            HttpClientResponse.fromWeb(
              request,
              Response.json({ downloads: count }, { status: 200 })
            )
          );
        })
      );

      const npmLayer = npmDownloadsHttpLayer.pipe(Layer.provide(fakeHttpLayer));

      const remoteRepos: readonly GitHubRepoSnapshot[] = [
        {
          defaultBranch: "main",
          files: emptyFiles("projects:\n  - 'packages/*'\n  - 'apps/*'\n"),
          isArchived: false,
          issues: [],
          latestRelease: "v0.1.0",
          openIssuesCount: 2,
          openPrsCount: 1,
          pullRequests: [],
          repo: "Hebilicious/gommage",
          stars: 15,
        },
        {
          defaultBranch: "main",
          files: {
            ...emptyFiles(),
            packageJsonText: JSON.stringify({
              name: "authjs-nuxt",
              version: "0.3.5",
            }),
          },
          isArchived: true,
          issues: [],
          latestRelease: "v0.3.5",
          openIssuesCount: 38,
          openPrsCount: 6,
          pullRequests: [],
          repo: "Hebilicious/authjs-nuxt",
          stars: 243,
        },
      ];

      const githubLayer = Layer.succeed(
        GitHubClient,
        GitHubClient.of({
          addIssueComment: () => Effect.die("unexpected write during metrics"),
          addLabels: () => Effect.die("unexpected write during metrics"),
          enablePullRequestAutoMerge: () =>
            Effect.die("unexpected write during metrics"),
          fetchRepoSnapshots: (repos) =>
            Effect.sync(() => {
              liveGitHubCalls += 1;
              return remoteRepos.filter((entry) => repos.includes(entry.repo));
            }),
        })
      );

      const fileFetcherLayer = Layer.succeed(
        WorkspaceFileFetcher,
        WorkspaceFileFetcher.of({
          listPackageManifests: (repo) =>
            Effect.sync(() => {
              if (repo === "Hebilicious/gommage") {
                return [
                  {
                    content: "projects:\n  - 'packages/*'\n  - 'apps/*'\n",
                    path: ".moon/workspace.yml",
                  },
                  {
                    content: JSON.stringify({
                      name: "@gommage/core",
                      version: "0.1.0",
                    }),
                    path: "packages/core/package.json",
                  },
                  {
                    content: JSON.stringify({
                      name: "@gommage/cli",
                      version: "0.1.0",
                    }),
                    path: "apps/cli/package.json",
                  },
                ];
              }
              return [];
            }),
        })
      );

      const depsLayer = Layer.mergeAll(
        storeLayer,
        noopAlarmSchedulerLayer,
        deterministicTokenGeneratorLayer("met"),
        githubLayer,
        unconfiguredDecisionClassifierLayer,
        unconfiguredPackageVersionCheckerLayer,
        fileFetcherLayer,
        npmLayer
      );
      const controlLayer = nestorControlPlaneLayer.pipe(
        Layer.provide(depsLayer)
      );

      yield* Effect.gen(function* () {
        const store = yield* NestorStore;
        const cp = yield* NestorControlPlane;

        yield* store.withSyncTx((tx) => {
          tx.upsertRepoPolicy({
            blueprint: "heb-stack",
            docsRepo: null,
            enabled: true,
            overrides: {},
            readmeTemplate: null,
            repo: "Hebilicious/gommage",
            tier: "active",
            updatedAt: "2026-12-07T00:00:00Z",
          });
          tx.upsertRepoPolicy({
            blueprint: "nuxt-module",
            docsRepo: null,
            enabled: false,
            overrides: {},
            readmeTemplate: null,
            repo: "Hebilicious/authjs-nuxt",
            tier: "unmaintained",
            updatedAt: "2026-12-07T00:00:00Z",
          });
          tx.upsertMetricSnapshot({
            breakdown: {},
            clones1d: 0,
            downloads1d: 60,
            downloads30d: 1650,
            openIssues: 5,
            openPrs: 2,
            repo: "Hebilicious/gommage",
            snapshotDate: "2026-12-07",
            stars: 14,
            views1d: 0,
          });
          tx.enqueueLedgerJob({
            attempts: 1,
            claimToken: null,
            claimedUntil: null,
            classifierJson: null,
            createdAt: "2026-12-08T00:00:00Z",
            digestSeenAt: null,
            headSha: "sha-merged",
            id: "job-merged-1",
            idempotencyKey: "Hebilicious/gommage:pr:1:sha-merged",
            implFamily: "anthropic",
            implModel: "claude-opus-5-5",
            kind: "pr",
            orchestrator: "t3",
            orchestratorRef: null,
            refNumber: 1,
            repo: "Hebilicious/gommage",
            reviewFamily: "openai",
            reviewModel: "gpt-6.2-sol",
            round: 1,
            shadowDecision: null,
            status: "automerged",
            summary: "Auto-merged fix",
            updatedAt: "2026-12-08T00:00:00Z",
          });
        });

        const collect1 = yield* cp.metricsCollect({
          snapshotDate: "2026-12-08",
        });
        assert.equal(collect1.collectedRepos, 2);
        assert.equal(collect1.snapshotDate, "2026-12-08");

        const collect2 = yield* cp.metricsCollect({
          snapshotDate: "2026-12-08",
        });
        assert.equal(collect2.collectedRepos, 2);

        const gommageRows = yield* store.withSyncTx((tx) =>
          tx.listMetricSnapshotsByRepo("Hebilicious/gommage")
        );
        assert.equal(gommageRows.length, 2);
        const [, dayRow] = gommageRows;
        assert.ok(dayRow !== undefined);
        assert.equal(dayRow.downloads1d, 70);
        assert.equal(dayRow.downloads30d, 1720);
        assert.ok(dayRow.breakdown["@gommage/core"] !== undefined);
        assert.ok(dayRow.breakdown["@gommage/cli"] !== undefined);

        const githubCallsBeforeOverview = liveGitHubCalls;
        const npmCallsBeforeOverview = liveNpmCalls;

        const badDateResult = yield* cp
          .metricsCollect({
            snapshotDate: "2026-99-99",
          })
          .pipe(Effect.result);
        assert.ok(Result.isFailure(badDateResult));

        const overview = yield* cp.metricsOverview({ days: 30 });
        assert.equal(liveGitHubCalls, githubCallsBeforeOverview);
        assert.equal(liveNpmCalls, npmCallsBeforeOverview);

        assert.equal(overview.totals.activeRepos, 1);
        assert.equal(overview.totals.automergedCount, 1);
        assert.equal(overview.totals.stars, 258);
        assert.equal(overview.totals.openIssues, 2);
        assert.equal(overview.totals.downloads30d, 3220);

        const archivedEntry = overview.repos.find(
          (entry) => entry.repo === "Hebilicious/authjs-nuxt"
        );
        assert.ok(archivedEntry !== undefined);
        assert.equal(archivedEntry.effectiveTier, "archived");
        assert.equal(archivedEntry.downloads30d, 1500);
        assert.equal(archivedEntry.openIssues, 38);
        assert.equal(archivedEntry.series?.length, 1);

        const gommageEntry = overview.repos.find(
          (entry) => entry.repo === "Hebilicious/gommage"
        );
        assert.ok(gommageEntry !== undefined);
        assert.equal(gommageEntry.packages.length, 2);
        assert.equal(gommageEntry.downloads30d, 1720);
        assert.equal(gommageEntry.series?.length, 2);

        assert.equal(overview.series.length, 2);
        assert.equal(overview.series[0]?.date, "2026-12-07");
        assert.equal(overview.series[0]?.openIssues, 5);
        assert.equal(overview.series[1]?.date, "2026-12-08");
        assert.equal(overview.series[1]?.openIssues, 2);

        const singleRepoWindow = yield* cp.metricsOverview({
          days: 1,
          repo: "Hebilicious/gommage",
        });
        assert.equal(singleRepoWindow.repos.length, 1);
        assert.equal(singleRepoWindow.series.length, 1);
        assert.equal(singleRepoWindow.series[0]?.date, "2026-12-08");
      }).pipe(Effect.provide(Layer.mergeAll(depsLayer, controlLayer)));
    })
);

testEffect(
  "runMaintenanceSweep verifies npm package versions fail-closed even when GitHub latestRelease is null",
  () =>
    Effect.gen(function* () {
      const db = new DatabaseSync(":memory:");
      const storeLayer = nodeSqliteStoreLayer(db);
      let isPublishedOnNpm = false;

      const githubLayer = Layer.succeed(
        GitHubClient,
        GitHubClient.of({
          addIssueComment: () => Effect.die("unexpected write"),
          addLabels: () => Effect.die("unexpected write"),
          enablePullRequestAutoMerge: () => Effect.die("unexpected write"),
          fetchRepoSnapshots: () =>
            Effect.succeed([
              {
                defaultBranch: "main",
                files: emptyFiles(
                  "projects:\n  - 'packages/*'\n  - 'apps/*'\n"
                ),
                isArchived: false,
                issues: [],
                latestRelease: null,
                openIssuesCount: 0,
                openPrsCount: 0,
                pullRequests: [],
                repo: "Hebilicious/gommage",
                stars: 1,
              },
            ]),
        })
      );

      const versionCheckerLayer = Layer.succeed(
        PackageVersionChecker,
        PackageVersionChecker.of({
          verifyPublished: (input) =>
            Effect.succeed({
              latestVersion: isPublishedOnNpm ? input.expectedVersion : "0.1.0",
              published: isPublishedOnNpm,
            }),
        })
      );

      const depsLayer = Layer.mergeAll(
        storeLayer,
        noopAlarmSchedulerLayer,
        deterministicTokenGeneratorLayer("rel"),
        githubLayer,
        unconfiguredDecisionClassifierLayer,
        versionCheckerLayer,
        Layer.succeed(
          WorkspaceFileFetcher,
          WorkspaceFileFetcher.of({
            listPackageManifests: () => Effect.succeed([]),
          })
        ),
        npmDownloadsHttpLayer.pipe(
          Layer.provide(
            Layer.succeed(
              HttpClient.HttpClient,
              HttpClient.make((request) =>
                Effect.succeed(
                  HttpClientResponse.fromWeb(
                    request,
                    Response.json({ downloads: 0 }, { status: 200 })
                  )
                )
              )
            )
          )
        )
      );
      const controlLayer = nestorControlPlaneLayer.pipe(
        Layer.provide(depsLayer)
      );

      yield* Effect.gen(function* () {
        const store = yield* NestorStore;
        const cp = yield* NestorControlPlane;

        yield* store.withSyncTx((tx) => {
          tx.upsertRepoPolicy({
            blueprint: "heb-stack",
            docsRepo: null,
            enabled: true,
            overrides: {},
            readmeTemplate: null,
            repo: "Hebilicious/gommage",
            tier: "active",
            updatedAt: "2026-12-08T00:00:00Z",
          });
          tx.upsertRepoSnapshot({
            compliance: {
              blueprintDrift: false,
              coderabbit: true,
              hebRelease: true,
              readme: true,
              renovate: true,
              skills: true,
            },
            defaultBranch: "main",
            isArchived: false,
            isMoonrepo: true,
            latestRelease: null,
            openIssues: 0,
            openPrs: 0,
            packages: [
              {
                dl30d: 876,
                name: "@gommage/cli",
                path: "apps/cli/package.json",
                registry: "npm",
                version: "0.1.1",
              },
            ],
            repo: "Hebilicious/gommage",
            stars: 1,
            syncedAt: "2026-12-08T00:00:00Z",
          });
        });

        const beforePublish = yield* cp.sweepRun({
          repo: "Hebilicious/gommage",
        });
        assert.equal(beforePublish.releasesVerified, 0);

        isPublishedOnNpm = true;
        const afterPublish = yield* cp.sweepRun({
          repo: "Hebilicious/gommage",
        });
        assert.equal(afterPublish.releasesVerified, 1);

        const releaseRow = yield* store.withSyncTx((tx) =>
          tx.getLedgerJobByKey(
            "Hebilicious/gommage:release:0:@gommage/cli@0.1.1"
          )
        );
        assert.equal(releaseRow?.status, "released");
        assert.equal(releaseRow?.headSha, "@gommage/cli@0.1.1");

        const idempotentRepeat = yield* cp.sweepRun({
          repo: "Hebilicious/gommage",
        });
        assert.equal(idempotentRepeat.releasesVerified, 0);
      }).pipe(Effect.provide(Layer.mergeAll(depsLayer, controlLayer)));
    })
);
