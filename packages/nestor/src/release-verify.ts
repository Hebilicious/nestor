import { Context, Effect, Layer, Schema } from "effect";
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";

import type {
  NestorUpstreamError,
  PackageSnapshot,
  RegistryKind,
} from "./contracts.ts";
import { NestorUpstreamErrorSchema } from "./contracts.ts";

export interface CheckPackagePublishedInput {
  readonly expectedVersion: string;
  readonly name: string;
  readonly registry: RegistryKind;
}

export interface CheckPackagePublishedOutput {
  readonly latestVersion: string | null;
  readonly published: boolean;
}

const NpmRegistryMetadataSchema = Schema.Struct({
  "dist-tags": Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  versions: Schema.optionalKey(Schema.Record(Schema.String, Schema.Unknown)),
});

/** Registry verification port confirming published versions after Changesets release merges. */
export class PackageVersionChecker extends Context.Service<
  PackageVersionChecker,
  {
    readonly verifyPublished: (
      input: CheckPackagePublishedInput
    ) => Effect.Effect<CheckPackagePublishedOutput, NestorUpstreamError>;
  }
>()("nestor/PackageVersionChecker") {}

function upstreamRegistryError(
  status: number,
  message: string
): NestorUpstreamError {
  return NestorUpstreamErrorSchema.make({
    message,
    service: "registry",
    status,
  });
}

function normalizeTagVersion(tag: string): string {
  const withoutPrefix = tag.startsWith("v") ? tag.slice(1) : tag;
  const atIndex = withoutPrefix.lastIndexOf("@");
  return atIndex === -1 ? withoutPrefix : withoutPrefix.slice(atIndex + 1);
}

/** Extract clean semver version string from Changesets tags (`v1.2.3` or `@scope/pkg@1.2.3`). */
export function parseExpectedReleaseVersion(
  latestRelease: string | null,
  packageName: string
): string | null {
  if (latestRelease === null) {
    return null;
  }
  const trimmed = latestRelease.trim();
  if (trimmed.length === 0) {
    return null;
  }
  if (trimmed.startsWith(`${packageName}@`)) {
    return trimmed.slice(packageName.length + 1);
  }
  return normalizeTagVersion(trimmed);
}

export function selectReleaseTargets(
  packages: readonly PackageSnapshot[],
  latestRelease: string | null
): readonly CheckPackagePublishedInput[] {
  if (packages.length === 0) {
    return [];
  }
  return packages
    .filter((pkg) => pkg.registry === "npm")
    .flatMap((pkg) => {
      const targetVersion =
        pkg.version.length > 0
          ? pkg.version
          : parseExpectedReleaseVersion(latestRelease, pkg.name);
      if (targetVersion === null || targetVersion.length === 0) {
        return [];
      }
      return [
        {
          expectedVersion: targetVersion,
          name: pkg.name,
          registry: pkg.registry,
        },
      ];
    });
}

/** Verify published npm package versions against the public npm registry via Effect HttpClient. */
export const npmPackageVersionCheckerLayer: Layer.Layer<
  PackageVersionChecker,
  never,
  HttpClient.HttpClient
> = Layer.effect(
  PackageVersionChecker,
  Effect.gen(function* () {
    const http = yield* HttpClient.HttpClient;

    return PackageVersionChecker.of({
      verifyPublished: (input) =>
        Effect.gen(function* () {
          if (input.registry !== "npm") {
            return { latestVersion: null, published: false };
          }
          const url = `https://registry.npmjs.org/${encodeURIComponent(input.name)}`;
          const request = HttpClientRequest.get(url).pipe(
            HttpClientRequest.setHeader("Accept", "application/json")
          );
          const response = yield* http
            .execute(request)
            .pipe(
              Effect.mapError((cause) =>
                upstreamRegistryError(
                  502,
                  `npm lookup failed: ${String(cause)}`
                )
              )
            );
          if (response.status === 404) {
            return { latestVersion: null, published: false };
          }
          if (response.status < 200 || response.status >= 300) {
            return yield* Effect.fail(
              upstreamRegistryError(
                response.status,
                `npm registry returned HTTP ${response.status} for "${input.name}".`
              )
            );
          }
          const decoded = yield* HttpClientResponse.schemaBodyJson(
            NpmRegistryMetadataSchema
          )(response).pipe(
            Effect.mapError((cause) =>
              upstreamRegistryError(
                502,
                `Invalid npm registry JSON for "${input.name}": ${String(cause)}`
              )
            )
          );
          const latestVersion = decoded["dist-tags"]?.latest ?? null;
          const published =
            decoded.versions?.[input.expectedVersion] !== undefined ||
            latestVersion === input.expectedVersion;
          return { latestVersion, published };
        }),
    });
  })
);

/** Non-network fallback layer reporting unverified packages when no registry client is configured. */
export const unconfiguredPackageVersionCheckerLayer: Layer.Layer<PackageVersionChecker> =
  Layer.succeed(
    PackageVersionChecker,
    PackageVersionChecker.of({
      verifyPublished: () =>
        Effect.succeed({ latestVersion: null, published: false }),
    })
  );
