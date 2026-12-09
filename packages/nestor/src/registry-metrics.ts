import { Context, DateTime, Effect, Layer, Option, Schema } from "effect";
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";

import type { NestorUpstreamError, RegistryKind } from "./contracts.ts";
import { NestorUpstreamErrorSchema } from "./contracts.ts";

export interface PackageDownloadsResult {
  readonly downloads1d: number;
  readonly downloads30d: number;
}

/** Unified registry downloads client supporting npm, crates.io, PyPI, and JSR. */
export class RegistryMetricsClient extends Context.Service<
  RegistryMetricsClient,
  {
    readonly fetchPackageDownloads: (
      registry: RegistryKind,
      packageName: string
    ) => Effect.Effect<PackageDownloadsResult, NestorUpstreamError>;
  }
>()("nestor/RegistryMetricsClient") {}

const NpmDownloadsPointSchema = Schema.Struct({
  downloads: Schema.Int,
});

const CratesDailyEntrySchema = Schema.Struct({
  date: Schema.String,
  downloads: Schema.Int,
});

const CratesDownloadsResponseSchema = Schema.Struct({
  meta: Schema.optionalKey(
    Schema.Struct({
      extra_downloads: Schema.optionalKey(Schema.Array(CratesDailyEntrySchema)),
    })
  ),
  version_downloads: Schema.Array(CratesDailyEntrySchema),
});

const PypiRecentResponseSchema = Schema.Struct({
  data: Schema.Struct({
    last_day: Schema.Int,
    last_month: Schema.Int,
    last_week: Schema.optionalKey(Schema.Int),
  }),
});

const JsrDownloadsResponseSchema = Schema.Struct({
  total: Schema.Array(
    Schema.Struct({
      count: Schema.Int,
      timeBucket: Schema.String,
    })
  ),
});

const SERVICE_BY_REGISTRY: Readonly<Record<RegistryKind, string>> = {
  crates: "crates-downloads",
  jsr: "jsr-downloads",
  npm: "npm-downloads",
  pypi: "pypi-downloads",
};

const DATE_PREFIX_PATTERN = /^\d{4}-\d{2}-\d{2}$/u;
const THIRTY_DAY_SPAN_MS = 29 * 86_400_000;

function registryUpstreamError(
  registry: RegistryKind,
  status: number,
  message: string
): NestorUpstreamError {
  return NestorUpstreamErrorSchema.make({
    message,
    service: SERVICE_BY_REGISTRY[registry],
    status,
  });
}

function getJsonBody<A, I>(
  http: HttpClient.HttpClient,
  registry: RegistryKind,
  url: string,
  schema: Schema.Codec<A, I>,
  packageName: string,
  extraHeaders: Readonly<Record<string, string>> = {}
): Effect.Effect<A | null, NestorUpstreamError> {
  return Effect.gen(function* () {
    let request = HttpClientRequest.get(url).pipe(
      HttpClientRequest.setHeader("Accept", "application/json")
    );
    for (const [headerName, headerValue] of Object.entries(extraHeaders)) {
      request = HttpClientRequest.setHeader(request, headerName, headerValue);
    }

    const response = yield* http
      .execute(request)
      .pipe(
        Effect.mapError((cause) =>
          registryUpstreamError(
            registry,
            502,
            `${registry} downloads request failed for "${packageName}": ${String(cause)}`
          )
        )
      );

    if (response.status === 404) {
      return null;
    }
    if (response.status < 200 || response.status >= 300) {
      return yield* Effect.fail(
        registryUpstreamError(
          registry,
          response.status,
          `${registry} downloads API returned HTTP ${String(response.status)} for "${packageName}".`
        )
      );
    }

    // BOUNDARY: Untrusted registry downloads API payload decoded via Effect Schema.
    return yield* HttpClientResponse.schemaBodyJson(schema)(response).pipe(
      Effect.mapError((cause) =>
        registryUpstreamError(
          registry,
          502,
          `Invalid ${registry} downloads response for "${packageName}": ${String(cause)}`
        )
      )
    );
  });
}

export function aggregateDatedDownloadCounts(
  dailyCounts: ReadonlyMap<string, number>
): PackageDownloadsResult {
  if (dailyCounts.size === 0) {
    return { downloads1d: 0, downloads30d: 0 };
  }

  let latestDate: string | null = null;
  for (const date of dailyCounts.keys()) {
    if (latestDate === null || date > latestDate) {
      latestDate = date;
    }
  }
  if (latestDate === null) {
    return { downloads1d: 0, downloads30d: 0 };
  }

  const parsedLatest = DATE_PREFIX_PATTERN.test(latestDate)
    ? DateTime.make(`${latestDate}T00:00:00Z`)
    : Option.none();
  const cutoffDate = Option.isSome(parsedLatest)
    ? DateTime.formatIso(
        DateTime.makeUnsafe(
          DateTime.toEpochMillis(parsedLatest.value) - THIRTY_DAY_SPAN_MS
        )
      ).slice(0, 10)
    : null;

  let downloads30d = 0;
  for (const [date, count] of dailyCounts) {
    if (date <= latestDate && (cutoffDate === null || date >= cutoffDate)) {
      downloads30d += count;
    }
  }

  return {
    downloads1d: dailyCounts.get(latestDate) ?? 0,
    downloads30d,
  };
}

function accumulateDailyCount(
  totals: Map<string, number>,
  rawDate: string,
  count: number
): void {
  const day = rawDate.slice(0, 10);
  if (!DATE_PREFIX_PATTERN.test(day)) {
    return;
  }
  totals.set(day, (totals.get(day) ?? 0) + count);
}

function fetchNpmDownloads(
  http: HttpClient.HttpClient,
  packageName: string
): Effect.Effect<PackageDownloadsResult, NestorUpstreamError> {
  const encoded = encodeURIComponent(packageName);
  return Effect.all({
    downloads1d: getJsonBody(
      http,
      "npm",
      `https://api.npmjs.org/downloads/point/last-day/${encoded}`,
      NpmDownloadsPointSchema,
      packageName
    ).pipe(Effect.map((decoded) => decoded?.downloads ?? 0)),
    downloads30d: getJsonBody(
      http,
      "npm",
      `https://api.npmjs.org/downloads/point/last-month/${encoded}`,
      NpmDownloadsPointSchema,
      packageName
    ).pipe(Effect.map((decoded) => decoded?.downloads ?? 0)),
  });
}

function fetchCratesDownloads(
  http: HttpClient.HttpClient,
  crateName: string
): Effect.Effect<PackageDownloadsResult, NestorUpstreamError> {
  return getJsonBody(
    http,
    "crates",
    `https://crates.io/api/v1/crates/${encodeURIComponent(crateName)}/downloads`,
    CratesDownloadsResponseSchema,
    crateName,
    { "User-Agent": "nestor-metrics (https://github.com/Hebilicious/nestor)" }
  ).pipe(
    Effect.map((decoded) => {
      if (decoded === null) {
        return { downloads1d: 0, downloads30d: 0 };
      }
      const dailyTotals = new Map<string, number>();
      for (const entry of decoded.version_downloads) {
        accumulateDailyCount(dailyTotals, entry.date, entry.downloads);
      }
      for (const extra of decoded.meta?.extra_downloads ?? []) {
        accumulateDailyCount(dailyTotals, extra.date, extra.downloads);
      }
      return aggregateDatedDownloadCounts(dailyTotals);
    })
  );
}

function fetchPypiDownloads(
  http: HttpClient.HttpClient,
  packageName: string
): Effect.Effect<PackageDownloadsResult, NestorUpstreamError> {
  const normalized = packageName.toLowerCase();
  return getJsonBody(
    http,
    "pypi",
    `https://pypistats.org/api/packages/${encodeURIComponent(normalized)}/recent`,
    PypiRecentResponseSchema,
    packageName
  ).pipe(
    Effect.map((decoded) =>
      decoded === null
        ? { downloads1d: 0, downloads30d: 0 }
        : {
            downloads1d: decoded.data.last_day,
            downloads30d: decoded.data.last_month,
          }
    )
  );
}

interface JsrSlug {
  readonly name: string;
  readonly scope: string;
}

function parseJsrPackageSlug(packageName: string): JsrSlug | null {
  if (!packageName.startsWith("@")) {
    return null;
  }
  const slashIndex = packageName.indexOf("/");
  if (slashIndex <= 1 || slashIndex >= packageName.length - 1) {
    return null;
  }
  return {
    name: packageName.slice(slashIndex + 1),
    scope: packageName.slice(1, slashIndex),
  };
}

function fetchJsrDownloads(
  http: HttpClient.HttpClient,
  packageName: string
): Effect.Effect<PackageDownloadsResult, NestorUpstreamError> {
  const slug = parseJsrPackageSlug(packageName);
  if (slug === null) {
    return Effect.fail(
      registryUpstreamError(
        "jsr",
        400,
        `Invalid JSR package identifier "${packageName}", expected @scope/name.`
      )
    );
  }

  return getJsonBody(
    http,
    "jsr",
    `https://api.jsr.io/scopes/${encodeURIComponent(slug.scope)}/packages/${encodeURIComponent(slug.name)}/downloads`,
    JsrDownloadsResponseSchema,
    packageName
  ).pipe(
    Effect.map((decoded) => {
      if (decoded === null) {
        return { downloads1d: 0, downloads30d: 0 };
      }
      const dailyTotals = new Map<string, number>();
      for (const bucket of decoded.total) {
        accumulateDailyCount(dailyTotals, bucket.timeBucket, bucket.count);
      }
      return aggregateDatedDownloadCounts(dailyTotals);
    })
  );
}

/** HTTP client layer fetching package downloads across npm, crates.io, PyPI, and JSR. */
export const registryMetricsHttpLayer: Layer.Layer<
  RegistryMetricsClient,
  never,
  HttpClient.HttpClient
> = Layer.effect(
  RegistryMetricsClient,
  Effect.gen(function* () {
    const http = yield* HttpClient.HttpClient;
    return RegistryMetricsClient.of({
      fetchPackageDownloads: (registry, packageName) => {
        switch (registry) {
          case "npm": {
            return fetchNpmDownloads(http, packageName);
          }
          case "crates": {
            return fetchCratesDownloads(http, packageName);
          }
          case "pypi": {
            return fetchPypiDownloads(http, packageName);
          }
          case "jsr": {
            return fetchJsrDownloads(http, packageName);
          }
          default: {
            const unreachable: never = registry;
            return Effect.fail(
              registryUpstreamError(
                "npm",
                400,
                `Unsupported package registry "${String(unreachable)}".`
              )
            );
          }
        }
      },
    });
  })
);

export const unconfiguredRegistryMetricsLayer: Layer.Layer<RegistryMetricsClient> =
  Layer.succeed(
    RegistryMetricsClient,
    RegistryMetricsClient.of({
      fetchPackageDownloads: (registry) =>
        Effect.fail(
          registryUpstreamError(
            registry,
            503,
            "RegistryMetricsClient is not configured."
          )
        ),
    })
  );
