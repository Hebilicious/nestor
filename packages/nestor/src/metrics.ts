import {
  Clock,
  Context,
  DateTime,
  Effect,
  Layer,
  Option,
  Result,
  Schema,
} from "effect";
import type { HttpClient } from "effect/http";

import type {
  AgentLedgerRecord,
  DerivedTier,
  MetricPoint,
  MetricSnapshotRecord,
  MetricsCollectInput,
  MetricsCollectOutput,
  MetricsOverviewInput,
  MetricsOverviewOutput,
  NestorStorageError,
  NestorUpstreamError,
  NestorValidationError,
  PackageSnapshot,
  PartialCollectorFailure,
  RegistryKind,
  RepoMetricsSummary,
  RepoPolicyRecord,
  RepoSnapshotRecord,
} from "./contracts.ts";
import {
  NestorUpstreamErrorSchema,
  NestorValidationErrorSchema,
} from "./contracts.ts";
import { parseConventionsConfig } from "./conventions.ts";
import { GitHubClient } from "./github.ts";
import type { GitHubReleasesMetrics, GitHubTrafficSummary } from "./github.ts";
import {
  RegistryMetricsClient,
  registryMetricsHttpLayer,
} from "./registry-metrics.ts";
import type { PackageDownloadsResult } from "./registry-metrics.ts";
import { NestorStore } from "./store.ts";
import { deriveComplianceFlags, deriveEffectiveTier } from "./sweep.ts";
import {
  WorkspaceFileFetcher,
  discoverWorkspacePackages,
} from "./workspace-discovery.ts";

export {
  RegistryMetricsClient,
  aggregateDatedDownloadCounts,
  registryMetricsHttpLayer,
  unconfiguredRegistryMetricsLayer,
} from "./registry-metrics.ts";
export type { PackageDownloadsResult } from "./registry-metrics.ts";

/** Legacy npm-only downloads port kept for direct test/adapter callers; delegates to RegistryMetricsClient. */
export class NpmDownloadsClient extends Context.Service<
  NpmDownloadsClient,
  {
    readonly fetchPackageDownloads: (
      packageName: string
    ) => Effect.Effect<PackageDownloadsResult, NestorUpstreamError>;
  }
>()("nestor/NpmDownloadsClient") {}

export const npmDownloadsHttpLayer: Layer.Layer<
  NpmDownloadsClient,
  never,
  HttpClient.HttpClient
> = Layer.effect(
  NpmDownloadsClient,
  Effect.gen(function* () {
    const registryClient = yield* RegistryMetricsClient;
    return NpmDownloadsClient.of({
      fetchPackageDownloads: (packageName) =>
        registryClient.fetchPackageDownloads("npm", packageName),
    });
  })
).pipe(Layer.provide(registryMetricsHttpLayer));

export const unconfiguredNpmDownloadsLayer: Layer.Layer<NpmDownloadsClient> =
  Layer.succeed(
    NpmDownloadsClient,
    NpmDownloadsClient.of({
      fetchPackageDownloads: () =>
        Effect.fail(
          NestorUpstreamErrorSchema.make({
            message: "NpmDownloadsClient is not configured.",
            service: "npm-downloads",
            status: 503,
          })
        ),
    })
  );

const SNAPSHOT_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/u;

const RESERVED_BREAKDOWN_KEYS = new Set([
  "byRegistry",
  "collectorErrors",
  "githubReleases",
  "packages",
  "traffic",
]);

const PriorReleaseBreakdownSchema = Schema.Struct({
  githubReleases: Schema.optionalKey(
    Schema.Struct({
      downloads1dDelta: Schema.optionalKey(Schema.Int),
      totalAssetDownloads: Schema.Int,
    })
  ),
});

// BOUNDARY: Decode stored metric breakdown_json to extract prior GitHub Release cumulative downloads.
const decodePriorReleaseBreakdown = Schema.decodeUnknownOption(
  PriorReleaseBreakdownSchema
);

function resolveSnapshotDate(
  explicitDate: string | undefined,
  nowMs: number
): Effect.Effect<string, NestorValidationError> {
  if (explicitDate === undefined) {
    return Effect.succeed(
      DateTime.formatIso(DateTime.makeUnsafe(nowMs)).slice(0, 10)
    );
  }
  const parsed = SNAPSHOT_DATE_PATTERN.test(explicitDate)
    ? DateTime.make(`${explicitDate}T00:00:00Z`)
    : Option.none();
  if (
    Option.isNone(parsed) ||
    DateTime.formatIso(parsed.value).slice(0, 10) !== explicitDate
  ) {
    return Effect.fail(
      NestorValidationErrorSchema.make({
        message: `Expected valid YYYY-MM-DD snapshotDate, got "${explicitDate}".`,
      })
    );
  }
  return Effect.succeed(explicitDate);
}

interface RegistryRollupBucket {
  downloads1d: number;
  downloads30d: number;
  packages: number;
}

interface PackageBreakdownResult {
  readonly byRegistry: Readonly<Record<RegistryKind, RegistryRollupBucket>>;
  readonly downloads1d: number;
  readonly downloads30d: number;
  readonly packageEntries: readonly (readonly [string, Schema.JsonObject])[];
  readonly partialFailures: readonly PartialCollectorFailure[];
  readonly updatedPackages: readonly PackageSnapshot[];
}

function collectRepoPackageDownloads(
  repo: string,
  packages: readonly PackageSnapshot[],
  downloadsClient: RegistryMetricsClient["Service"]
): Effect.Effect<PackageBreakdownResult> {
  return Effect.gen(function* () {
    let total1d = 0;
    let total30d = 0;
    const byRegistry: Record<RegistryKind, RegistryRollupBucket> = {
      crates: { downloads1d: 0, downloads30d: 0, packages: 0 },
      jsr: { downloads1d: 0, downloads30d: 0, packages: 0 },
      npm: { downloads1d: 0, downloads30d: 0, packages: 0 },
      pypi: { downloads1d: 0, downloads30d: 0, packages: 0 },
    };
    const updatedPackages: PackageSnapshot[] = [];
    const packageEntries: [string, Schema.JsonObject][] = [];
    const partialFailures: PartialCollectorFailure[] = [];

    for (const pkg of packages) {
      const result = yield* downloadsClient
        .fetchPackageDownloads(pkg.registry, pkg.name)
        .pipe(Effect.result);

      let downloads1d = 0;
      let downloads30d = pkg.dl30d;
      let collectorError: string | null = null;

      if (Result.isSuccess(result)) {
        ({ downloads1d, downloads30d } = result.success);
      } else {
        collectorError = result.failure.message;
        partialFailures.push({
          collector: `registry:${pkg.registry}:${pkg.name}`,
          message: result.failure.message,
          repo,
        });
      }

      total1d += downloads1d;
      total30d += downloads30d;
      const bucket = byRegistry[pkg.registry];
      bucket.downloads1d += downloads1d;
      bucket.downloads30d += downloads30d;
      bucket.packages += 1;

      updatedPackages.push({
        ...pkg,
        dl30d: downloads30d,
      });
      const breakdownPayload =
        collectorError === null
          ? {
              downloads1d,
              downloads30d,
              path: pkg.path,
              registry: pkg.registry,
              version: pkg.version,
            }
          : {
              downloads1d,
              downloads30d,
              error: collectorError,
              path: pkg.path,
              registry: pkg.registry,
              version: pkg.version,
            };
      packageEntries.push([pkg.name, breakdownPayload]);
    }

    return {
      byRegistry,
      downloads1d: total1d,
      downloads30d: total30d,
      packageEntries,
      partialFailures,
      updatedPackages,
    };
  });
}

function readPriorReleaseTotals(
  existingRows: readonly MetricSnapshotRecord[],
  snapshotDate: string
): number | null {
  const earlierDescending = existingRows
    .filter((row) => row.snapshotDate < snapshotDate)
    .toSorted((left, right) =>
      right.snapshotDate.localeCompare(left.snapshotDate)
    );
  for (const row of earlierDescending) {
    const decoded = decodePriorReleaseBreakdown(row.breakdown);
    if (Option.isNone(decoded)) {
      continue;
    }
    const total = decoded.value.githubReleases?.totalAssetDownloads;
    if (total !== undefined) {
      return total;
    }
  }
  return null;
}

const RELEASE_WINDOW_SPAN_MS = 29 * 86_400_000;

function sumPrior30dReleaseDeltas(
  existingRows: readonly MetricSnapshotRecord[],
  snapshotDate: string
): number {
  const parsedEnd = DateTime.make(`${snapshotDate}T00:00:00Z`);
  const cutoffDate = Option.isSome(parsedEnd)
    ? DateTime.formatIso(
        DateTime.makeUnsafe(
          DateTime.toEpochMillis(parsedEnd.value) - RELEASE_WINDOW_SPAN_MS
        )
      ).slice(0, 10)
    : null;
  let total = 0;
  for (const row of existingRows) {
    if (
      row.snapshotDate >= snapshotDate ||
      (cutoffDate !== null && row.snapshotDate < cutoffDate)
    ) {
      continue;
    }
    const decoded = decodePriorReleaseBreakdown(row.breakdown);
    if (Option.isSome(decoded)) {
      total += decoded.value.githubReleases?.downloads1dDelta ?? 0;
    }
  }
  return total;
}

interface DailyTrafficPair {
  clones: number;
  views: number;
}

function buildTrafficDateMap(
  summary: GitHubTrafficSummary | null
): ReadonlyMap<string, DailyTrafficPair> {
  const byDate = new Map<string, DailyTrafficPair>();
  if (summary === null) {
    return byDate;
  }
  for (const day of summary.views) {
    const existing = byDate.get(day.date);
    if (existing === undefined) {
      byDate.set(day.date, { clones: 0, views: day.count });
    } else {
      existing.views = day.count;
    }
  }
  for (const day of summary.clones) {
    const existing = byDate.get(day.date);
    if (existing === undefined) {
      byDate.set(day.date, { clones: day.count, views: 0 });
    } else {
      existing.clones = day.count;
    }
  }
  return byDate;
}

function buildRepoSnapshotBreakdown(params: {
  readonly packageResult: PackageBreakdownResult;
  readonly releaseDelta1d: number;
  readonly releaseDownloads30d: number;
  readonly releases: GitHubReleasesMetrics | null;
  readonly repoFailures: readonly PartialCollectorFailure[];
  readonly todayTraffic: DailyTrafficPair;
  readonly trafficArchivedDays: number;
}): Schema.JsonObject {
  const {
    packageResult,
    releaseDelta1d,
    releaseDownloads30d,
    releases,
    repoFailures,
    todayTraffic,
    trafficArchivedDays,
  } = params;
  const packageObj = Object.fromEntries(packageResult.packageEntries);
  const topLevelPackages: [string, Schema.JsonObject][] = [];
  for (const [name, entry] of packageResult.packageEntries) {
    if (!RESERVED_BREAKDOWN_KEYS.has(name)) {
      topLevelPackages.push([name, entry]);
    }
  }

  return {
    ...Object.fromEntries(topLevelPackages),
    byRegistry: {
      crates: { ...packageResult.byRegistry.crates },
      jsr: { ...packageResult.byRegistry.jsr },
      npm: { ...packageResult.byRegistry.npm },
      pypi: { ...packageResult.byRegistry.pypi },
    },
    collectorErrors: repoFailures.map((item) => ({
      collector: item.collector,
      message: item.message,
    })),
    githubReleases:
      releases === null
        ? null
        : {
            downloads1dDelta: releaseDelta1d,
            downloads30dDelta: releaseDownloads30d,
            releaseCount: releases.releaseCount,
            totalAssetDownloads: releases.totalAssetDownloads,
          },
    packages: packageObj,
    traffic: {
      archivedDays: trafficArchivedDays,
      clones1d: todayTraffic.clones,
      views1d: todayTraffic.views,
    },
  };
}

/**
 * Collect multi-registry package downloads (npm, crates.io, PyPI, JSR), GitHub Releases
 * asset downloads, GitHub repository counts, and 14-day GitHub Traffic into `metric_snapshots`
 * (idempotent by `(repo, snapshot_date)`) with per-collector partial-failure resilience.
 * Includes read-only metrics collection for GitHub-archived repositories with zero GitHub writes.
 */
export function collectPortfolioMetrics(
  input: MetricsCollectInput
): Effect.Effect<
  MetricsCollectOutput,
  NestorStorageError | NestorUpstreamError | NestorValidationError,
  NestorStore | GitHubClient | WorkspaceFileFetcher | RegistryMetricsClient
> {
  return Effect.gen(function* () {
    const store = yield* NestorStore;
    const github = yield* GitHubClient;
    const fileFetcher = yield* WorkspaceFileFetcher;
    const downloadsClient = yield* RegistryMetricsClient;
    const nowMs = yield* Clock.currentTimeMillis;
    const nowIso = DateTime.formatIso(DateTime.makeUnsafe(nowMs));
    const snapshotDate = yield* resolveSnapshotDate(input.snapshotDate, nowMs);

    const policies = yield* store.withSyncTx((tx) => {
      if (input.repo !== undefined) {
        const single = tx.getRepoPolicy(input.repo);
        return single === null ? [] : [single];
      }
      return tx.listRepoPolicies();
    });

    if (policies.length === 0) {
      return { collectedRepos: 0, snapshotDate };
    }

    const remoteSnapshots = yield* github.fetchRepoSnapshots(
      policies.map((entry) => entry.repo)
    );

    const existingState = yield* store.withSyncTx((tx) => {
      const snapshotMap = new Map(
        tx.listRepoSnapshots().map((entry) => [entry.repo, entry])
      );
      const metricsByRepo = new Map<string, MetricSnapshotRecord[]>();
      for (const row of tx.listMetricSnapshots()) {
        const bucket = metricsByRepo.get(row.repo);
        if (bucket === undefined) {
          metricsByRepo.set(row.repo, [row]);
        } else {
          bucket.push(row);
        }
      }
      return { metricsByRepo, snapshotMap };
    });

    const policyByRepo = new Map(
      policies.map((policy) => [policy.repo, policy])
    );

    let collectedRepos = 0;
    const partialFailures: PartialCollectorFailure[] = [];

    for (const remote of remoteSnapshots) {
      const manifests = yield* fileFetcher.listPackageManifests(
        remote.repo,
        remote.defaultBranch
      );
      const existingSnapshot = existingState.snapshotMap.get(remote.repo);
      const existingRepoMetrics =
        existingState.metricsByRepo.get(remote.repo) ?? [];
      const existingMetricsByDate = new Map(
        existingRepoMetrics.map((row) => [row.snapshotDate, row])
      );

      const discovered = discoverWorkspacePackages({
        existingPackages: existingSnapshot?.packages ?? [],
        manifests,
        repoFiles: remote.files,
      });

      const collected = yield* collectRepoPackageDownloads(
        remote.repo,
        discovered,
        downloadsClient
      );
      const repoFailures: PartialCollectorFailure[] = [
        ...collected.partialFailures,
      ];

      const releasesResult = yield* github
        .fetchRepoReleases(remote.repo)
        .pipe(Effect.result);
      let releases: GitHubReleasesMetrics | null = null;
      let releaseDelta1d = 0;
      const priorReleaseDeltas30d = sumPrior30dReleaseDeltas(
        existingRepoMetrics,
        snapshotDate
      );
      if (Result.isSuccess(releasesResult)) {
        releases = releasesResult.success;
        const previousTotal = readPriorReleaseTotals(
          existingRepoMetrics,
          snapshotDate
        );
        if (previousTotal !== null) {
          releaseDelta1d = Math.max(
            0,
            releases.totalAssetDownloads - previousTotal
          );
        }
      } else {
        repoFailures.push({
          collector: "github:releases",
          message: releasesResult.failure.message,
          repo: remote.repo,
        });
      }
      const releaseDownloads30d = priorReleaseDeltas30d + releaseDelta1d;

      const trafficResult = yield* github
        .fetchRepoTraffic(remote.repo)
        .pipe(Effect.result);
      let trafficSummary: GitHubTrafficSummary | null = null;
      if (Result.isSuccess(trafficResult)) {
        trafficSummary = trafficResult.success;
        for (const err of trafficSummary.partialErrors ?? []) {
          repoFailures.push({
            collector: `github:traffic:${err.endpoint}`,
            message: err.message,
            repo: remote.repo,
          });
        }
      } else {
        repoFailures.push({
          collector: "github:traffic",
          message: trafficResult.failure.message,
          repo: remote.repo,
        });
      }

      for (const failure of repoFailures) {
        partialFailures.push(failure);
      }

      const trafficByDate = buildTrafficDateMap(trafficSummary);
      const todayTraffic = trafficByDate.get(snapshotDate) ?? {
        clones: 0,
        views: 0,
      };
      const policy = policyByRepo.get(remote.repo);
      const blueprint = policy?.blueprint ?? null;
      const overrides = policy?.overrides ?? null;
      const breakdown = buildRepoSnapshotBreakdown({
        packageResult: collected,
        releaseDelta1d,
        releaseDownloads30d,
        releases,
        repoFailures,
        todayTraffic,
        trafficArchivedDays: trafficByDate.size,
      });

      yield* store.withSyncTx((tx) => {
        const conventions = parseConventionsConfig(
          tx.getRuntimeConfig("conventions")?.value ?? null
        );
        tx.upsertRepoSnapshot({
          compliance: deriveComplianceFlags(
            remote.files,
            blueprint,
            overrides,
            conventions
          ),
          defaultBranch: remote.defaultBranch,
          isArchived: remote.isArchived,
          isMoonrepo:
            remote.files.moonWorkspaceText !== null ||
            manifests.some((file) => file.path === ".moon/workspace.yml"),
          latestRelease: remote.latestRelease,
          openIssues: remote.openIssuesCount,
          openPrs: remote.openPrsCount,
          packages: collected.updatedPackages,
          repo: remote.repo,
          stars: remote.stars,
          syncedAt: nowIso,
        });

        for (const [dayDate, traffic] of trafficByDate) {
          if (dayDate === snapshotDate) {
            continue;
          }
          const priorRow = existingMetricsByDate.get(dayDate);
          if (priorRow === undefined) {
            tx.upsertMetricSnapshot({
              breakdown: { source: "github-traffic-backfill" },
              clones1d: traffic.clones,
              downloads1d: 0,
              downloads30d: 0,
              openIssues: 0,
              openPrs: 0,
              repo: remote.repo,
              snapshotDate: dayDate,
              stars: 0,
              views1d: traffic.views,
            });
          } else {
            tx.upsertMetricSnapshot({
              breakdown: priorRow.breakdown,
              clones1d: traffic.clones,
              downloads1d: priorRow.downloads1d,
              downloads30d: priorRow.downloads30d,
              openIssues: priorRow.openIssues,
              openPrs: priorRow.openPrs,
              repo: priorRow.repo,
              snapshotDate: priorRow.snapshotDate,
              stars: priorRow.stars,
              views1d: traffic.views,
            });
          }
        }

        tx.upsertMetricSnapshot({
          breakdown,
          clones1d: todayTraffic.clones,
          downloads1d: collected.downloads1d + releaseDelta1d,
          downloads30d: collected.downloads30d + releaseDownloads30d,
          openIssues: remote.openIssuesCount,
          openPrs: remote.openPrsCount,
          repo: remote.repo,
          snapshotDate,
          stars: remote.stars,
          views1d: todayTraffic.views,
        });
      });

      collectedRepos += 1;
    }

    return partialFailures.length === 0
      ? { collectedRepos, snapshotDate }
      : { collectedRepos, partialFailures, snapshotDate };
  });
}

function buildLatestMetricByRepo(
  snapshots: readonly MetricSnapshotRecord[]
): ReadonlyMap<string, MetricSnapshotRecord> {
  const latestByRepo = new Map<string, MetricSnapshotRecord>();
  for (const row of snapshots) {
    const prev = latestByRepo.get(row.repo);
    if (prev === undefined || row.snapshotDate >= prev.snapshotDate) {
      latestByRepo.set(row.repo, row);
    }
  }
  return latestByRepo;
}

function computeRepoDownloads30d(
  snapshot: RepoSnapshotRecord | undefined,
  latestMetric: MetricSnapshotRecord | undefined
): number {
  if (latestMetric !== undefined) {
    return latestMetric.downloads30d;
  }
  if (snapshot === undefined) {
    return 0;
  }
  return snapshot.packages.reduce((sum, pkg) => sum + pkg.dl30d, 0);
}

function toMetricPoint(row: MetricSnapshotRecord): MetricPoint {
  return {
    clones1d: row.clones1d,
    date: row.snapshotDate,
    downloads1d: row.downloads1d,
    downloads30d: row.downloads30d,
    openIssues: row.openIssues,
    openPrs: row.openPrs,
    stars: row.stars,
    views1d: row.views1d,
  };
}

function windowCutoffDate(
  metricRows: readonly MetricSnapshotRecord[],
  daysLimit: number
): string | null {
  let latestDate: string | null = null;
  for (const row of metricRows) {
    if (latestDate === null || row.snapshotDate > latestDate) {
      latestDate = row.snapshotDate;
    }
  }
  if (latestDate === null) {
    return null;
  }
  const latestUtc = DateTime.make(`${latestDate}T00:00:00Z`);
  if (Option.isNone(latestUtc)) {
    return null;
  }
  const cutoffMs =
    DateTime.toEpochMillis(latestUtc.value) - (daysLimit - 1) * 86_400_000;
  return DateTime.formatIso(DateTime.makeUnsafe(cutoffMs)).slice(0, 10);
}

function buildRepoSeriesByRepo(
  metricRows: readonly MetricSnapshotRecord[],
  cutoffDate: string | null
): ReadonlyMap<string, readonly MetricPoint[]> {
  const byRepo = new Map<string, MetricSnapshotRecord[]>();
  for (const row of metricRows) {
    if (cutoffDate !== null && row.snapshotDate < cutoffDate) {
      continue;
    }
    const existing = byRepo.get(row.repo);
    if (existing === undefined) {
      byRepo.set(row.repo, [row]);
    } else {
      existing.push(row);
    }
  }
  const result = new Map<string, readonly MetricPoint[]>();
  for (const [repo, rows] of byRepo) {
    result.set(
      repo,
      rows
        .toSorted((left, right) =>
          left.snapshotDate.localeCompare(right.snapshotDate)
        )
        .map(toMetricPoint)
    );
  }
  return result;
}

function buildRepoSummary(
  policy: RepoPolicyRecord,
  snapshot: RepoSnapshotRecord | undefined,
  latestMetric: MetricSnapshotRecord | undefined,
  series: readonly MetricPoint[]
): RepoMetricsSummary {
  return {
    downloads30d: computeRepoDownloads30d(snapshot, latestMetric),
    effectiveTier: deriveEffectiveTier(
      policy.tier,
      snapshot?.isArchived ?? false
    ),
    openIssues: latestMetric?.openIssues ?? snapshot?.openIssues ?? 0,
    openPrs: latestMetric?.openPrs ?? snapshot?.openPrs ?? 0,
    packages: snapshot?.packages ?? [],
    repo: policy.repo,
    series,
    stars: latestMetric?.stars ?? snapshot?.stars ?? 0,
  };
}

function aggregateSeries(
  metricRows: readonly MetricSnapshotRecord[],
  cutoffDate: string | null,
  tiersByRepo: ReadonlyMap<string, DerivedTier>,
  includeArchivedBurndown: boolean
): readonly MetricPoint[] {
  const byDate = new Map<
    string,
    {
      clones1d: number;
      downloads1d: number;
      downloads30d: number;
      openIssues: number;
      openPrs: number;
      stars: number;
      views1d: number;
    }
  >();

  for (const row of metricRows) {
    if (cutoffDate !== null && row.snapshotDate < cutoffDate) {
      continue;
    }
    let bucket = byDate.get(row.snapshotDate);
    if (bucket === undefined) {
      bucket = {
        clones1d: 0,
        downloads1d: 0,
        downloads30d: 0,
        openIssues: 0,
        openPrs: 0,
        stars: 0,
        views1d: 0,
      };
      byDate.set(row.snapshotDate, bucket);
    }
    const isArchived = tiersByRepo.get(row.repo) === "archived";
    bucket.downloads1d += row.downloads1d;
    bucket.downloads30d += row.downloads30d;
    bucket.stars += row.stars;
    if (includeArchivedBurndown || !isArchived) {
      bucket.openIssues += row.openIssues;
      bucket.openPrs += row.openPrs;
    }
    bucket.views1d += row.views1d;
    bucket.clones1d += row.clones1d;
  }

  return [...byDate.entries()]
    .toSorted(([leftDate], [rightDate]) => leftDate.localeCompare(rightDate))
    .map(([date, totals]) => ({
      clones1d: totals.clones1d,
      date,
      downloads1d: totals.downloads1d,
      downloads30d: totals.downloads30d,
      openIssues: totals.openIssues,
      openPrs: totals.openPrs,
      stars: totals.stars,
      views1d: totals.views1d,
    }));
}

function countAutomergedJobs(
  ledgerRows: readonly AgentLedgerRecord[],
  targetRepo: string | undefined
): number {
  let total = 0;
  for (const row of ledgerRows) {
    if (targetRepo !== undefined && row.repo !== targetRepo) {
      continue;
    }
    if (row.status === "automerged" || row.status === "released") {
      total += 1;
    }
  }
  return total;
}

/**
 * Compute portfolio totals, per-repo multi-package summaries + series, and chronological download +
 * open-issue burndown series directly from DO SQLite with zero live external API calls.
 */
export function getMetricsOverview(
  input: MetricsOverviewInput
): Effect.Effect<MetricsOverviewOutput, NestorStorageError, NestorStore> {
  const daysLimit = Math.max(1, input.days ?? 30);

  return Effect.gen(function* () {
    const store = yield* NestorStore;
    const data = yield* store.withSyncTx((tx) => {
      const policies =
        input.repo === undefined
          ? tx.listRepoPolicies()
          : tx
              .listRepoPolicies()
              .filter((policy) => policy.repo === input.repo);
      const snapshots = new Map(
        tx.listRepoSnapshots().map((entry) => [entry.repo, entry])
      );
      const metricRows =
        input.repo === undefined
          ? tx.listMetricSnapshots()
          : tx.listMetricSnapshotsByRepo(input.repo);
      const ledgerRows = tx.listLedgerJobs();
      return { ledgerRows, metricRows, policies, snapshots };
    });

    const latestByRepo = buildLatestMetricByRepo(data.metricRows);
    const cutoffDate = windowCutoffDate(data.metricRows, daysLimit);
    const repoSeries = buildRepoSeriesByRepo(data.metricRows, cutoffDate);

    const repos = data.policies
      .map((policy) =>
        buildRepoSummary(
          policy,
          data.snapshots.get(policy.repo),
          latestByRepo.get(policy.repo),
          repoSeries.get(policy.repo) ?? []
        )
      )
      .toSorted((left, right) => left.repo.localeCompare(right.repo));

    const tiersByRepo = new Map<string, DerivedTier>(
      repos.map((entry) => [entry.repo, entry.effectiveTier])
    );
    const includeArchivedBurndown = input.repo !== undefined;
    const burndownRepos = includeArchivedBurndown
      ? repos
      : repos.filter((entry) => entry.effectiveTier !== "archived");

    const totals = {
      activeRepos: repos.filter((entry) => entry.effectiveTier === "active")
        .length,
      automergedCount: countAutomergedJobs(data.ledgerRows, input.repo),
      downloads30d: repos.reduce((sum, entry) => sum + entry.downloads30d, 0),
      openIssues: burndownRepos.reduce(
        (sum, entry) => sum + entry.openIssues,
        0
      ),
      stars: repos.reduce((sum, entry) => sum + entry.stars, 0),
    };

    const series = aggregateSeries(
      data.metricRows,
      cutoffDate,
      tiersByRepo,
      includeArchivedBurndown
    );
    return { repos, series, totals };
  });
}
