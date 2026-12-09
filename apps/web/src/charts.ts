import { AsyncResult } from "@effect/atom-vue";
import type {
  ComplianceFlags,
  DerivedTier,
  DigestItem,
  MetricPoint,
  MetricsOverviewOutput,
  PackageSnapshot,
  RepoInventoryEntry,
  RepoMetricsSummary,
} from "@nestor/acidcat/nestor";
import { Option } from "effect";

export type ActiveRoute = "overview" | "portfolio";
export type TierFilter = "all" | DerivedTier;

export const TIER_FILTERS: readonly TierFilter[] = [
  "all",
  "active",
  "wip",
  "maintenance",
  "unmaintained",
  "archived",
];

export interface ChartNode {
  readonly date: string;
  readonly value: number;
  readonly x: number;
  readonly y: number;
}

export interface SparklineChartModel {
  readonly areaPath: string;
  readonly endDate: string;
  readonly latestValue: number;
  readonly linePath: string;
  readonly maxValue: number;
  readonly minValue: number;
  readonly nodes: readonly ChartNode[];
  readonly startDate: string;
}

export interface OutcomeState<T> {
  readonly error: string | null;
  readonly loading: boolean;
  readonly value: T | null;
}

export function unwrapRpcOutcome<T>(
  result: AsyncResult.AsyncResult<
    | { readonly ok: true; readonly value: T }
    | { readonly error: { readonly reason: string }; readonly ok: false },
    string
  >
): OutcomeState<T> {
  const loaded = Option.getOrNull(AsyncResult.value(result));
  if (loaded === null) {
    return {
      error: Option.getOrNull(AsyncResult.error(result)),
      loading: AsyncResult.isWaiting(result),
      value: null,
    };
  }
  if (!loaded.ok) {
    return { error: loaded.error.reason, loading: false, value: null };
  }
  return {
    error: null,
    loading: AsyncResult.isWaiting(result),
    value: loaded.value,
  };
}

export interface PortfolioRow {
  readonly compliance: ComplianceFlags | null;
  readonly downloads30d: number;
  readonly effectiveTier: DerivedTier;
  readonly enabled: boolean;
  readonly latestRelease: string | null;
  readonly openIssues: number;
  readonly openPrs: number;
  readonly packages: readonly PackageSnapshot[];
  readonly repo: string;
  readonly stars: number;
}

const CHART_WIDTH = 320;
const CHART_HEIGHT = 110;
const PAD_X = 12;
const PAD_TOP = 14;
const PAD_BOTTOM = 22;

export function routeFromPathname(pathname: string): ActiveRoute {
  return pathname === "/repos" || pathname.startsWith("/repos/")
    ? "portfolio"
    : "overview";
}

export function formatNumber(value: number): string {
  return value.toLocaleString("en-US");
}

export function sanitizeUrl(raw: string): string {
  return raw.startsWith("https://") ? raw : "about:blank";
}

export function githubRepoUrl(repo: string): string {
  return sanitizeUrl(
    `https://github.com/${encodeURI(repo.replace(/^\/+/u, ""))}`
  );
}

export function githubItemUrl(repo: string, item: DigestItem): string {
  const cleanRepo = encodeURI(repo.replace(/^\/+/u, ""));
  if (item.refNumber === null) {
    return sanitizeUrl(`https://github.com/${cleanRepo}`);
  }
  const segment = item.kind === "issue" ? "issues" : "pull";
  return sanitizeUrl(
    `https://github.com/${cleanRepo}/${segment}/${String(item.refNumber)}`
  );
}

export function formatPackageList(
  packages: readonly PackageSnapshot[]
): string {
  if (packages.length === 0) {
    return "—";
  }
  return packages.map((pkg) => `${pkg.name}@${pkg.version}`).join(", ");
}

export function packageRegistryTags(
  packages: readonly PackageSnapshot[]
): readonly string[] {
  return [...new Set(packages.map((pkg) => pkg.registry))].toSorted(
    (left, right) => left.localeCompare(right)
  );
}

export function buildSparklineChart(
  series: readonly MetricPoint[],
  pickValue: (point: MetricPoint) => number
): SparklineChartModel | null {
  if (series.length === 0) {
    return null;
  }
  const values = series.map(pickValue);
  const minValue = Math.min(...values);
  const maxValue = Math.max(...values);
  const span = Math.max(1, maxValue - minValue);
  const plotWidth = CHART_WIDTH - PAD_X * 2;
  const plotHeight = CHART_HEIGHT - PAD_TOP - PAD_BOTTOM;
  const baseY = PAD_TOP + plotHeight;

  const nodes: ChartNode[] = series.map((point, index) => {
    const value = values[index] ?? 0;
    const x =
      series.length === 1
        ? CHART_WIDTH / 2
        : PAD_X + (index / (series.length - 1)) * plotWidth;
    const y = PAD_TOP + (1 - (value - minValue) / span) * plotHeight;
    return {
      date: point.date,
      value,
      x: Math.round(x * 10) / 10,
      y: Math.round(y * 10) / 10,
    };
  });

  const linePath = nodes
    .map(
      (node, index) =>
        `${index === 0 ? "M" : "L"}${String(node.x)} ${String(node.y)}`
    )
    .join(" ");

  const [first] = nodes;
  const last = nodes.at(-1);
  const areaPath =
    first === undefined || last === undefined
      ? ""
      : `${linePath} L${String(last.x)} ${String(baseY)} L${String(first.x)} ${String(baseY)} Z`;

  return {
    areaPath,
    endDate: last?.date ?? "",
    latestValue: last?.value ?? 0,
    linePath,
    maxValue,
    minValue,
    nodes,
    startDate: first?.date ?? "",
  };
}

interface SnapshotMetricsFallback {
  readonly compliance: ComplianceFlags | null;
  readonly openIssues: number;
  readonly openPrs: number;
  readonly packages: readonly PackageSnapshot[];
  readonly stars: number;
}

function snapshotMetricsFallback(
  item: RepoInventoryEntry
): SnapshotMetricsFallback {
  const { snapshot } = item;
  if (snapshot === null) {
    return {
      compliance: null,
      openIssues: 0,
      openPrs: 0,
      packages: [],
      stars: 0,
    };
  }
  return {
    compliance: snapshot.compliance,
    openIssues: snapshot.openIssues,
    openPrs: snapshot.openPrs,
    packages: snapshot.packages,
    stars: snapshot.stars,
  };
}

function toPortfolioRow(
  item: RepoInventoryEntry,
  summary: RepoMetricsSummary | undefined
): PortfolioRow {
  const fallback = snapshotMetricsFallback(item);
  return {
    compliance: fallback.compliance,
    downloads30d: summary === undefined ? 0 : summary.downloads30d,
    effectiveTier:
      summary === undefined ? item.effectiveTier : summary.effectiveTier,
    enabled: item.enabled,
    latestRelease: item.snapshot?.latestRelease ?? null,
    openIssues:
      summary === undefined ? fallback.openIssues : summary.openIssues,
    openPrs: summary === undefined ? fallback.openPrs : summary.openPrs,
    packages: summary === undefined ? fallback.packages : summary.packages,
    repo: item.repo,
    stars: summary === undefined ? fallback.stars : summary.stars,
  };
}

export function mergePortfolioRows(
  items: readonly RepoInventoryEntry[],
  overview: MetricsOverviewOutput | null
): readonly PortfolioRow[] {
  const summaryByRepo = new Map<string, RepoMetricsSummary>(
    (overview?.repos ?? []).map((entry) => [entry.repo, entry])
  );

  return items
    .map((item) => toPortfolioRow(item, summaryByRepo.get(item.repo)))
    .toSorted((left, right) => left.repo.localeCompare(right.repo));
}

export interface ComplianceBadge {
  readonly id: string;
  readonly label: string;
  readonly status: "alarm" | "muted" | "ok" | "warn";
}

export function complianceBadges(
  compliance: ComplianceFlags | null
): readonly ComplianceBadge[] {
  if (compliance === null) {
    return [{ id: "unsynced", label: "Not synced", status: "muted" }];
  }
  const badges: ComplianceBadge[] = [
    compliance.blueprintDrift
      ? { id: "drift", label: "Drift", status: "alarm" }
      : { id: "drift", label: "Compliant", status: "ok" },
    {
      id: "renovate",
      label: "Renovate",
      status: compliance.renovate ? "ok" : "warn",
    },
    {
      id: "release",
      label: "Release",
      status: compliance.hebRelease ? "ok" : "warn",
    },
  ];
  if (compliance.shaPinnedActions !== undefined) {
    badges.push({
      id: "sha-pins",
      label: "SHA Pins",
      status: compliance.shaPinnedActions ? "ok" : "warn",
    });
  }
  badges.push(
    {
      id: "skills",
      label: "Skills",
      status: compliance.skills ? "ok" : "muted",
    },
    {
      id: "readme",
      label: "README",
      status: compliance.readme ? "ok" : "muted",
    }
  );
  return badges;
}

export function formatCompliance(compliance: ComplianceFlags | null): string {
  if (compliance === null) {
    return "Not synced";
  }
  const labels: string[] = [];
  if (compliance.renovate) {
    labels.push("Renovate");
  }
  if (compliance.hebRelease) {
    labels.push("Release");
  }
  if (compliance.shaPinnedActions === true) {
    labels.push("SHA Pins");
  }
  if (compliance.blueprintDrift) {
    labels.push("Drift");
  }
  return labels.length === 0 ? "Missing checks" : labels.join(" · ");
}
