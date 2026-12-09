import {
  Clock,
  Context,
  DateTime,
  Effect,
  Layer,
  Option,
  Schema,
} from "effect";
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";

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
  RepoMetricsSummary,
  RepoPolicyRecord,
  RepoSnapshotRecord,
} from "./contracts.ts";
import {
  NestorUpstreamErrorSchema,
  NestorValidationErrorSchema,
} from "./contracts.ts";
import { GitHubClient } from "./github.ts";
import { NestorStore } from "./store.ts";
import { deriveComplianceFlags, deriveEffectiveTier } from "./sweep.ts";
import {
  WorkspaceFileFetcher,
  discoverWorkspacePackages,
} from "./workspace-discovery.ts";

export interface PackageDownloadsResult {
  readonly downloads1d: number;
  readonly downloads30d: number;
}

const NpmDownloadsPointSchema = Schema.Struct({
  downloads: Schema.Int,
});

/** Registry downloads port fetching daily and 30-day counts from api.npmjs.org. */
export class NpmDownloadsClient extends Context.Service<
  NpmDownloadsClient,
  {
    readonly fetchPackageDownloads: (
      packageName: string
    ) => Effect.Effect<PackageDownloadsResult, NestorUpstreamError>;
  }
>()("nestor/NpmDownloadsClient") {}

function npmUpstreamError(
  status: number,
  message: string
): NestorUpstreamError {
  return NestorUpstreamErrorSchema.make({
    message,
    service: "npm-downloads",
    status,
  });
}

function fetchPointCount(
  http: HttpClient.HttpClient,
  period: "last-day" | "last-month",
  packageName: string
): Effect.Effect<number, NestorUpstreamError> {
  return Effect.gen(function* () {
    const url = `https://api.npmjs.org/downloads/point/${period}/${encodeURIComponent(packageName)}`;
    const request = HttpClientRequest.get(url).pipe(
      HttpClientRequest.setHeader("Accept", "application/json")
    );
    const response = yield* http
      .execute(request)
      .pipe(
        Effect.mapError((cause) =>
          npmUpstreamError(
            502,
            `npm downloads request failed: ${String(cause)}`
          )
        )
      );

    if (response.status === 404) {
      return 0;
    }
    if (response.status < 200 || response.status >= 300) {
      return yield* Effect.fail(
        npmUpstreamError(
          response.status,
          `npm downloads API returned HTTP ${response.status} for "${packageName}".`
        )
      );
    }

    // BOUNDARY: Untrusted npm downloads API payload decoded via Effect Schema.
    const decoded = yield* HttpClientResponse.schemaBodyJson(
      NpmDownloadsPointSchema
    )(response).pipe(
      Effect.mapError((cause) =>
        npmUpstreamError(
          502,
          `Invalid npm downloads response for "${packageName}": ${String(cause)}`
        )
      )
    );
    return decoded.downloads;
  });
}

export const npmDownloadsHttpLayer: Layer.Layer<
  NpmDownloadsClient,
  never,
  HttpClient.HttpClient
> = Layer.effect(
  NpmDownloadsClient,
  Effect.gen(function* () {
    const http = yield* HttpClient.HttpClient;
    return NpmDownloadsClient.of({
      fetchPackageDownloads: (packageName) =>
        Effect.all({
          downloads1d: fetchPointCount(http, "last-day", packageName),
          downloads30d: fetchPointCount(http, "last-month", packageName),
        }),
    });
  })
);

export const unconfiguredNpmDownloadsLayer: Layer.Layer<NpmDownloadsClient> =
  Layer.succeed(
    NpmDownloadsClient,
    NpmDownloadsClient.of({
      fetchPackageDownloads: () =>
        Effect.fail(
          npmUpstreamError(503, "NpmDownloadsClient is not configured.")
        ),
    })
  );

const SNAPSHOT_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/u;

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

interface PackageBreakdownResult {
  readonly breakdown: Schema.JsonObject;
  readonly downloads1d: number;
  readonly downloads30d: number;
  readonly updatedPackages: readonly PackageSnapshot[];
}

function collectRepoPackageDownloads(
  packages: readonly PackageSnapshot[],
  downloadsClient: NpmDownloadsClient["Service"]
): Effect.Effect<PackageBreakdownResult, NestorUpstreamError> {
  return Effect.gen(function* () {
    let total1d = 0;
    let total30d = 0;
    const updatedPackages: PackageSnapshot[] = [];
    const breakdownEntries: [string, Schema.JsonObject][] = [];

    for (const pkg of packages) {
      if (pkg.registry === "npm") {
        const counts = yield* downloadsClient.fetchPackageDownloads(pkg.name);
        total1d += counts.downloads1d;
        total30d += counts.downloads30d;
        updatedPackages.push({
          ...pkg,
          dl30d: counts.downloads30d,
        });
        breakdownEntries.push([
          pkg.name,
          {
            downloads1d: counts.downloads1d,
            downloads30d: counts.downloads30d,
            path: pkg.path,
            registry: pkg.registry,
            version: pkg.version,
          },
        ]);
      } else {
        total30d += pkg.dl30d;
        updatedPackages.push(pkg);
        breakdownEntries.push([
          pkg.name,
          {
            downloads1d: 0,
            downloads30d: pkg.dl30d,
            path: pkg.path,
            registry: pkg.registry,
            version: pkg.version,
          },
        ]);
      }
    }

    return {
      breakdown: Object.fromEntries(breakdownEntries),
      downloads1d: total1d,
      downloads30d: total30d,
      updatedPackages,
    };
  });
}

/**
 * Collect multi-package npm downloads and GitHub repository counts into `metric_snapshots`
 * (idempotent by `(repo, snapshot_date)`) and update `repo_snapshots.packages_json`.
 * Includes read-only metrics collection for GitHub-archived repositories with zero GitHub writes.
 */
export function collectPortfolioMetrics(
  input: MetricsCollectInput
): Effect.Effect<
  MetricsCollectOutput,
  NestorStorageError | NestorUpstreamError | NestorValidationError,
  NestorStore | GitHubClient | WorkspaceFileFetcher | NpmDownloadsClient
> {
  return Effect.gen(function* () {
    const store = yield* NestorStore;
    const github = yield* GitHubClient;
    const fileFetcher = yield* WorkspaceFileFetcher;
    const downloadsClient = yield* NpmDownloadsClient;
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

    const existingSnapshots = yield* store.withSyncTx(
      (tx) =>
        new Map(tx.listRepoSnapshots().map((entry) => [entry.repo, entry]))
    );

    const policyByRepo = new Map(
      policies.map((policy) => [policy.repo, policy])
    );

    let collectedRepos = 0;

    for (const remote of remoteSnapshots) {
      const manifests = yield* fileFetcher.listPackageManifests(
        remote.repo,
        remote.defaultBranch
      );
      const existingSnapshot = existingSnapshots.get(remote.repo);
      const discovered = discoverWorkspacePackages({
        existingPackages: existingSnapshot?.packages ?? [],
        manifests,
        repoFiles: remote.files,
      });

      const collected = yield* collectRepoPackageDownloads(
        discovered,
        downloadsClient
      );
      const blueprint = policyByRepo.get(remote.repo)?.blueprint ?? null;

      yield* store.withSyncTx((tx) => {
        tx.upsertRepoSnapshot({
          compliance: deriveComplianceFlags(remote.files, blueprint, {
            isPrivate: remote.isPrivate === true,
          }),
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

        tx.upsertMetricSnapshot({
          breakdown: collected.breakdown,
          clones1d: 0,
          downloads1d: collected.downloads1d,
          downloads30d: collected.downloads30d,
          openIssues: remote.openIssuesCount,
          openPrs: remote.openPrsCount,
          repo: remote.repo,
          snapshotDate,
          stars: remote.stars,
          views1d: 0,
        });
      });

      collectedRepos += 1;
    }

    return { collectedRepos, snapshotDate };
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
