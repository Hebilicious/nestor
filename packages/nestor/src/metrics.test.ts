import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";

import { Effect, Layer, Result } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";

import { testEffect } from "../../../features/support/vitest-adapter.ts";
import { NestorUpstreamErrorSchema } from "./contracts.ts";
import {
  nestorControlPlaneLayer,
  unconfiguredDecisionClassifierLayer,
} from "./control-plane.ts";
import { GitHubClient } from "./github.ts";
import type { GitHubRepoSnapshot } from "./github.ts";
import { RegistryMetricsClient, registryMetricsHttpLayer } from "./metrics.ts";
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
    nestorSkillText: null,
    agentsMdText: "# AGENTS",
    cargoTomlText: null,
    ciWorkflowText: null,
    hasSkillsDir: true,
    jsrJsonText: null,
    kazixConfigText: null,
    kazixPklText: null,
    moonWorkspaceText,
    oxfmtConfigText: "export default {};",
    oxlintConfigText: "export default {};",
    packageJsonText: JSON.stringify({ name: "gommage-root", private: true }),
    pnpmWorkspaceText: "packages:\n  - 'packages/*'\n  - 'apps/*'\n",
    pyprojectText: null,
    readmeText: "# repo",
    releaseWorkflowText: "uses: actions/create-github-app-token",
    renovateConfigText: "{}",
    skillNames: [],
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

      const registryLayer = registryMetricsHttpLayer.pipe(
        Layer.provide(fakeHttpLayer)
      );

      const remoteRepos: readonly GitHubRepoSnapshot[] = [
        {
          defaultBranch: "main",
          files: emptyFiles("projects:\n  - 'packages/*'\n  - 'apps/*'\n"),
          isArchived: false,
          issues: [],
          latestRelease: "v0.1.0",
          mergedPullRequests: [],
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
          mergedPullRequests: [],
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
          fetchRepoReleases: () =>
            Effect.succeed({ releaseCount: 0, totalAssetDownloads: 0 }),
          fetchRepoSnapshots: (repos) =>
            Effect.sync(() => {
              liveGitHubCalls += 1;
              return remoteRepos.filter((entry) => repos.includes(entry.repo));
            }),
          fetchRepoTraffic: () => Effect.succeed({ clones: [], views: [] }),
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
        registryLayer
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
            reviewModel: "gpt-6.3-astra",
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
          fetchRepoReleases: () =>
            Effect.succeed({ releaseCount: 0, totalAssetDownloads: 0 }),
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
                mergedPullRequests: [],
                openIssuesCount: 0,
                openPrsCount: 0,
                pullRequests: [],
                repo: "Hebilicious/gommage",
                stars: 1,
              },
            ]),
          fetchRepoTraffic: () => Effect.succeed({ clones: [], views: [] }),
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
        registryMetricsHttpLayer.pipe(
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

testEffect(
  "registryMetricsHttpLayer decodes crates.io, PyPI, JSR, and npm responses plus 404 and decode failures",
  () =>
    Effect.gen(function* () {
      let cratesUserAgent = "";
      const fakeHttpLayer = Layer.succeed(
        HttpClient.HttpClient,
        HttpClient.make((request) => {
          const { url } = request;
          if (url.startsWith("https://crates.io/api/v1/crates/acidcat/")) {
            cratesUserAgent = request.headers["user-agent"] ?? "";
            return Effect.succeed(
              HttpClientResponse.fromWeb(
                request,
                Response.json(
                  {
                    meta: {
                      extra_downloads: [
                        { date: "2026-12-08", downloads: 5 },
                        { date: "2026-10-01", downloads: 999 },
                      ],
                    },
                    version_downloads: [
                      { date: "2026-12-08", downloads: 12 },
                      { date: "2026-12-01", downloads: 40 },
                    ],
                  },
                  { status: 200 }
                )
              )
            );
          }
          if (
            url === "https://pypistats.org/api/packages/acid-cat-catalog/recent"
          ) {
            return Effect.succeed(
              HttpClientResponse.fromWeb(
                request,
                Response.json(
                  {
                    data: { last_day: 9, last_month: 280, last_week: 70 },
                    package: "acid-cat-catalog",
                    type: "recent_downloads",
                  },
                  { status: 200 }
                )
              )
            );
          }
          if (
            url ===
            "https://api.jsr.io/scopes/hebilicious/packages/cssforge/downloads"
          ) {
            return Effect.succeed(
              HttpClientResponse.fromWeb(
                request,
                Response.json(
                  {
                    total: [
                      { count: 100, timeBucket: "2026-10-01T00:00:00Z" },
                      { count: 25, timeBucket: "2026-12-07T00:00:00Z" },
                      { count: 8, timeBucket: "2026-12-08T00:00:00Z" },
                      { count: 4, timeBucket: "2026-12-08T12:00:00Z" },
                    ],
                  },
                  { status: 200 }
                )
              )
            );
          }
          if (url.includes("missing-crate") || url.includes("missing-pypi")) {
            return Effect.succeed(
              HttpClientResponse.fromWeb(
                request,
                Response.json({ detail: "not found" }, { status: 404 })
              )
            );
          }
          if (url.includes("bad-json-pkg")) {
            return Effect.succeed(
              HttpClientResponse.fromWeb(
                request,
                Response.json({ unexpected: "shape" }, { status: 200 })
              )
            );
          }
          return Effect.succeed(
            HttpClientResponse.fromWeb(
              request,
              Response.json({ downloads: 3 }, { status: 200 })
            )
          );
        })
      );

      yield* Effect.gen(function* () {
        const client = yield* RegistryMetricsClient;

        const crates = yield* client.fetchPackageDownloads("crates", "acidcat");
        assert.equal(crates.downloads1d, 17);
        assert.equal(crates.downloads30d, 57);
        assert.equal(cratesUserAgent.includes("nestor-metrics"), true);

        const pypi = yield* client.fetchPackageDownloads(
          "pypi",
          "acid-cat-catalog"
        );
        assert.equal(pypi.downloads1d, 9);
        assert.equal(pypi.downloads30d, 280);

        const jsr = yield* client.fetchPackageDownloads(
          "jsr",
          "@hebilicious/cssforge"
        );
        assert.equal(jsr.downloads1d, 12);
        assert.equal(jsr.downloads30d, 37);

        const notFoundCrates = yield* client.fetchPackageDownloads(
          "crates",
          "missing-crate"
        );
        assert.deepEqual(notFoundCrates, { downloads1d: 0, downloads30d: 0 });

        const invalidJsrSlug = yield* client
          .fetchPackageDownloads("jsr", "not-scoped")
          .pipe(Effect.result);
        assert.ok(Result.isFailure(invalidJsrSlug));

        const malformed = yield* client
          .fetchPackageDownloads("pypi", "bad-json-pkg")
          .pipe(Effect.result);
        assert.ok(Result.isFailure(malformed));
      }).pipe(
        Effect.provide(
          registryMetricsHttpLayer.pipe(Layer.provide(fakeHttpLayer))
        )
      );
    })
);

testEffect(
  "collectPortfolioMetrics archives 14-day traffic idempotently, adds GitHub Releases deltas, and isolates partial collector failures",
  () =>
    Effect.gen(function* () {
      const db = new DatabaseSync(":memory:");
      const storeLayer = nodeSqliteStoreLayer(db);
      let failCrates = true;
      let failTraffic = true;

      const registryLayer = Layer.succeed(
        RegistryMetricsClient,
        RegistryMetricsClient.of({
          fetchPackageDownloads: (registry, packageName) => {
            if (registry === "crates" && failCrates) {
              return Effect.fail(
                NestorUpstreamErrorSchema.make({
                  message: "crates.io 503",
                  service: "crates-downloads",
                  status: 503,
                })
              );
            }
            if (registry === "pypi" && packageName === "acid-cat-catalog") {
              return Effect.succeed({ downloads1d: 6, downloads30d: 180 });
            }
            if (registry === "jsr" && packageName === "@hebilicious/cssforge") {
              return Effect.succeed({ downloads1d: 4, downloads30d: 90 });
            }
            if (registry === "crates" && packageName === "acidcat") {
              return Effect.succeed({ downloads1d: 15, downloads30d: 350 });
            }
            return Effect.succeed({ downloads1d: 2, downloads30d: 50 });
          },
        })
      );

      const snapshot: GitHubRepoSnapshot = {
        defaultBranch: "main",
        files: {
          ...emptyFiles("projects: []"),
          cargoTomlText: '[package]\nname = "acidcat"\nversion = "0.4.0"\n',
          jsrJsonText: JSON.stringify({
            name: "@hebilicious/cssforge",
            version: "0.2.0",
          }),
          packageJsonText: null,
          pyprojectText:
            '[project]\nname = "acid-cat-catalog"\nversion = "0.1.2"\n',
        },
        isArchived: false,
        issues: [],
        latestRelease: "v0.4.0",
        mergedPullRequests: [],
        openIssuesCount: 3,
        openPrsCount: 1,
        pullRequests: [],
        repo: "Hebilicious/acidcat",
        stars: 88,
      };

      const githubLayer = Layer.succeed(
        GitHubClient,
        GitHubClient.of({
          addIssueComment: () => Effect.die("unexpected write"),
          addLabels: () => Effect.die("unexpected write"),
          enablePullRequestAutoMerge: () => Effect.die("unexpected write"),
          fetchRepoReleases: () =>
            Effect.succeed({ releaseCount: 3, totalAssetDownloads: 145 }),
          fetchRepoSnapshots: () => Effect.succeed([snapshot]),
          fetchRepoTraffic: () => {
            if (failTraffic) {
              return Effect.fail(
                NestorUpstreamErrorSchema.make({
                  message: "Traffic endpoint 403",
                  service: "github",
                  status: 403,
                })
              );
            }
            return Effect.succeed({
              clones: [
                { count: 2, date: "2026-12-01", uniques: 1 },
                { count: 4, date: "2026-12-07", uniques: 3 },
                { count: 6, date: "2026-12-08", uniques: 5 },
              ],
              views: [
                { count: 14, date: "2026-12-01", uniques: 9 },
                { count: 31, date: "2026-12-07", uniques: 18 },
                { count: 42, date: "2026-12-08", uniques: 25 },
              ],
            });
          },
        })
      );

      const depsLayer = Layer.mergeAll(
        storeLayer,
        noopAlarmSchedulerLayer,
        deterministicTokenGeneratorLayer("multi"),
        githubLayer,
        unconfiguredDecisionClassifierLayer,
        unconfiguredPackageVersionCheckerLayer,
        Layer.succeed(
          WorkspaceFileFetcher,
          WorkspaceFileFetcher.of({
            listPackageManifests: () => Effect.succeed([]),
          })
        ),
        registryLayer
      );
      const controlLayer = nestorControlPlaneLayer.pipe(
        Layer.provide(depsLayer)
      );

      try {
        yield* Effect.gen(function* () {
          const store = yield* NestorStore;
          const cp = yield* NestorControlPlane;

          yield* store.withSyncTx((tx) => {
            tx.upsertRepoPolicy({
              blueprint: "rust-cli",
              docsRepo: null,
              enabled: true,
              overrides: {},
              readmeTemplate: null,
              repo: "Hebilicious/acidcat",
              tier: "active",
              updatedAt: "2026-12-07T00:00:00Z",
            });
            tx.upsertRepoSnapshot({
              compliance: {
                blueprintDrift: false,
                hebRelease: true,
                readme: true,
                renovate: true,
                skills: true,
              },
              defaultBranch: "main",
              isArchived: false,
              isMoonrepo: false,
              latestRelease: "v0.4.0",
              openIssues: 4,
              openPrs: 0,
              packages: [
                {
                  dl30d: 310,
                  name: "acidcat",
                  path: "Cargo.toml",
                  registry: "crates",
                  version: "0.4.0",
                },
              ],
              repo: "Hebilicious/acidcat",
              stars: 85,
              syncedAt: "2026-12-07T00:00:00Z",
            });
            tx.upsertMetricSnapshot({
              breakdown: {
                githubReleases: {
                  downloads1dDelta: 10,
                  totalAssetDownloads: 120,
                },
              },
              clones1d: 0,
              downloads1d: 20,
              downloads30d: 480,
              openIssues: 4,
              openPrs: 0,
              repo: "Hebilicious/acidcat",
              snapshotDate: "2026-12-06",
              stars: 84,
              views1d: 0,
            });
            // Interleaved backfill row without githubReleases validates baseline walk-back.
            tx.upsertMetricSnapshot({
              breakdown: { source: "github-traffic-backfill" },
              clones1d: 0,
              downloads1d: 20,
              downloads30d: 500,
              openIssues: 4,
              openPrs: 0,
              repo: "Hebilicious/acidcat",
              snapshotDate: "2026-12-07",
              stars: 85,
              views1d: 0,
            });
          });

          // Partial failure pass: crates.io & traffic fail, but PyPI, JSR, and GitHub Releases persist cleanly.
          const partialRun = yield* cp.metricsCollect({
            snapshotDate: "2026-12-08",
          });
          assert.equal(partialRun.collectedRepos, 1);
          assert.equal(partialRun.partialFailures?.length, 2);

          const partialRows = yield* store.withSyncTx((tx) =>
            tx.listMetricSnapshotsByRepo("Hebilicious/acidcat")
          );
          const partialToday = partialRows.find(
            (row) => row.snapshotDate === "2026-12-08"
          );
          assert.ok(partialToday !== undefined);
          // 6 (pypi) + 4 (jsr) + 25 (release delta 145 - 120) = 35;
          // 30d combines 310 (prior crate) + 180 (pypi) + 90 (jsr) + 35 (30d release deltas 10 + 25) = 615.
          assert.equal(partialToday.downloads1d, 35);
          assert.equal(partialToday.downloads30d, 615);

          // Recovery pass: crates.io & traffic recover and backfill historical 14-day traffic without overwriting downloads.
          failCrates = false;
          failTraffic = false;
          const recoveredRun = yield* cp.metricsCollect({
            snapshotDate: "2026-12-08",
          });
          assert.equal(recoveredRun.collectedRepos, 1);
          assert.equal(recoveredRun.partialFailures, undefined);

          const allRows = yield* store.withSyncTx((tx) =>
            tx.listMetricSnapshotsByRepo("Hebilicious/acidcat")
          );
          const dec01 = allRows.find((r) => r.snapshotDate === "2026-12-01");
          const dec07 = allRows.find((r) => r.snapshotDate === "2026-12-07");
          const dec08 = allRows.find((r) => r.snapshotDate === "2026-12-08");
          assert.equal(dec01?.views1d, 14);
          assert.equal(dec01?.clones1d, 2);
          // Existing 2026-12-07 row keeps its download counts while gaining archived views/clones.
          assert.equal(dec07?.downloads1d, 20);
          assert.equal(dec07?.downloads30d, 500);
          assert.equal(dec07?.views1d, 31);
          assert.equal(dec07?.clones1d, 4);
          // Today combines all recovered registries + rolling release deltas + traffic.
          assert.equal(dec08?.downloads1d, 50);
          assert.equal(dec08?.downloads30d, 655);
          assert.equal(dec08?.views1d, 42);
          assert.equal(dec08?.clones1d, 6);
          assert.ok(dec08?.breakdown.byRegistry !== undefined);
          assert.ok(dec08?.breakdown.githubReleases !== undefined);
        }).pipe(Effect.provide(Layer.mergeAll(depsLayer, controlLayer)));
      } finally {
        db.close();
      }
    })
);
