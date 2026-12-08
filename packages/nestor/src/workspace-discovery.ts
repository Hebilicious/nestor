import { Context, Effect, Layer, Option, Schema } from "effect";

import type {
  NestorUpstreamError,
  NestorValidationError,
  PackageSnapshot,
  RegistryKind,
} from "./contracts.ts";
import type { GitHubRepoFilesSummary } from "./github.ts";

export interface DiscoveredManifestFile {
  readonly content: string;
  readonly path: string;
}

/** Port for listing workspace package manifests (`.moon/workspace.yml`, `pnpm-workspace.yaml`, `package.json`, etc.). */
export class WorkspaceFileFetcher extends Context.Service<
  WorkspaceFileFetcher,
  {
    readonly listPackageManifests: (
      repo: string,
      defaultBranch: string
    ) => Effect.Effect<
      readonly DiscoveredManifestFile[],
      NestorUpstreamError | NestorValidationError
    >;
  }
>()("nestor/WorkspaceFileFetcher") {}

export const emptyWorkspaceFileFetcherLayer: Layer.Layer<WorkspaceFileFetcher> =
  Layer.succeed(
    WorkspaceFileFetcher,
    WorkspaceFileFetcher.of({
      listPackageManifests: () => Effect.succeed([]),
    })
  );

const PackageManifestSchema = Schema.fromJsonString(
  Schema.Struct({
    name: Schema.String,
    private: Schema.optionalKey(Schema.Boolean),
    version: Schema.optionalKey(Schema.String),
  })
);
const decodePackageManifest = Schema.decodeUnknownOption(PackageManifestSchema);

const JsrManifestSchema = Schema.fromJsonString(
  Schema.Struct({
    name: Schema.String,
    version: Schema.optionalKey(Schema.String),
  })
);
const decodeJsrManifest = Schema.decodeUnknownOption(JsrManifestSchema);

function extractTomlStringField(content: string, key: string): string | null {
  const escapedKey = key.replaceAll(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  const match = new RegExp(
    `^\\s*${escapedKey}\\s*=\\s*"(?<value>[^"]+)"`,
    "mu"
  ).exec(content);
  return match?.groups?.value ?? null;
}

function parseNpmPackageJson(
  path: string,
  content: string,
  existingDl30d: ReadonlyMap<string, number>
): PackageSnapshot | null {
  const parsed = decodePackageManifest(content);
  if (Option.isNone(parsed) || parsed.value.private === true) {
    return null;
  }
  const { name } = parsed.value;
  return {
    dl30d: existingDl30d.get(`npm:${name}`) ?? 0,
    name,
    path,
    registry: "npm",
    version: parsed.value.version ?? "0.0.0",
  };
}

function parseCargoManifest(
  path: string,
  content: string,
  existingDl30d: ReadonlyMap<string, number>
): PackageSnapshot | null {
  const name = extractTomlStringField(content, "name");
  if (name === null) {
    return null;
  }
  const version = extractTomlStringField(content, "version") ?? "0.0.0";
  return {
    dl30d: existingDl30d.get(`crates:${name}`) ?? 0,
    name,
    path,
    registry: "crates",
    version,
  };
}

function parsePyprojectManifest(
  path: string,
  content: string,
  existingDl30d: ReadonlyMap<string, number>
): PackageSnapshot | null {
  const name = extractTomlStringField(content, "name");
  if (name === null) {
    return null;
  }
  const version = extractTomlStringField(content, "version") ?? "0.0.0";
  return {
    dl30d: existingDl30d.get(`pypi:${name}`) ?? 0,
    name,
    path,
    registry: "pypi",
    version,
  };
}

function parseJsrManifest(
  path: string,
  content: string,
  existingDl30d: ReadonlyMap<string, number>
): PackageSnapshot | null {
  const parsed = decodeJsrManifest(content);
  if (Option.isNone(parsed)) {
    return null;
  }
  const { name } = parsed.value;
  return {
    dl30d: existingDl30d.get(`jsr:${name}`) ?? 0,
    name,
    path,
    registry: "jsr",
    version: parsed.value.version ?? "0.0.0",
  };
}

/** Extract configured workspace glob patterns from `.moon/workspace.yml` and `pnpm-workspace.yaml`. */
export function parseWorkspacePatterns(params: {
  readonly moonWorkspaceText: string | null;
  readonly pnpmWorkspaceText: string | null;
}): readonly string[] {
  const patterns = new Set<string>();
  const combined = [
    params.moonWorkspaceText ?? "",
    params.pnpmWorkspaceText ?? "",
  ]
    .filter((entry) => entry.length > 0)
    .join("\n");

  for (const line of combined.split("\n")) {
    const bulletMatch = /^\s*-\s*["']?(?<glob>[^"'#\s]+)["']?/u.exec(line);
    if (bulletMatch?.groups?.glob !== undefined) {
      patterns.add(bulletMatch.groups.glob.replace(/^\.\//u, ""));
      continue;
    }
    const inlineMatch =
      /^\s*[A-Za-z0-9_-]+\s*:\s*["'](?<glob>[^"']+)["']\s*$/u.exec(line);
    if (
      inlineMatch?.groups?.glob !== undefined &&
      inlineMatch.groups.glob.includes("/")
    ) {
      patterns.add(inlineMatch.groups.glob.replace(/^\.\//u, ""));
    }
  }
  return [...patterns];
}

function normalizePatternToRegex(pattern: string): RegExp {
  const escaped = pattern
    .replaceAll(/[.+^${}()|[\]\\]/gu, "\\$&")
    .replaceAll("**", "::DOUBLE::")
    .replaceAll("*", "[^/]+")
    .replaceAll("::DOUBLE::", ".*");
  return new RegExp(`^${escaped}$`, "u");
}

function matchesWorkspaceGlobs(
  memberDir: string,
  globs: readonly string[]
): boolean {
  if (memberDir === "" || globs.length === 0) {
    return true;
  }
  return globs.some((pattern) => {
    const cleanPattern = pattern.replace(/\/+$/u, "");
    return normalizePatternToRegex(cleanPattern).test(memberDir);
  });
}

function parseManifestByPath(
  file: DiscoveredManifestFile,
  existingDl30d: ReadonlyMap<string, number>
): PackageSnapshot | null {
  if (file.path === "package.json" || file.path.endsWith("/package.json")) {
    return parseNpmPackageJson(file.path, file.content, existingDl30d);
  }
  if (file.path === "Cargo.toml" || file.path.endsWith("/Cargo.toml")) {
    return parseCargoManifest(file.path, file.content, existingDl30d);
  }
  if (file.path === "pyproject.toml" || file.path.endsWith("/pyproject.toml")) {
    return parsePyprojectManifest(file.path, file.content, existingDl30d);
  }
  if (file.path === "jsr.json" || file.path.endsWith("/jsr.json")) {
    return parseJsrManifest(file.path, file.content, existingDl30d);
  }
  return null;
}

function packageKey(registry: RegistryKind, name: string): string {
  return `${registry}:${name}`;
}

function memberDirectoryOf(filePath: string): string {
  const lastSlash = filePath.lastIndexOf("/");
  return lastSlash === -1 ? "" : filePath.slice(0, lastSlash);
}

/**
 * Discover all publishable packages across single-package and Moonrepo/pnpm multi-package
 * workspaces (`package.json`, `Cargo.toml`, `pyproject.toml`, `jsr.json`).
 */
export function discoverWorkspacePackages(params: {
  readonly existingPackages?: readonly PackageSnapshot[];
  readonly manifests: readonly DiscoveredManifestFile[];
  readonly repoFiles: GitHubRepoFilesSummary;
}): readonly PackageSnapshot[] {
  const existingDl30d = new Map<string, number>();
  for (const pkg of params.existingPackages ?? []) {
    existingDl30d.set(packageKey(pkg.registry, pkg.name), pkg.dl30d);
  }

  const moonFile = params.manifests.find(
    (entry) => entry.path === ".moon/workspace.yml"
  );
  const pnpmFile = params.manifests.find(
    (entry) => entry.path === "pnpm-workspace.yaml"
  );

  const globs = parseWorkspacePatterns({
    moonWorkspaceText: moonFile?.content ?? params.repoFiles.moonWorkspaceText,
    pnpmWorkspaceText: pnpmFile?.content ?? params.repoFiles.pnpmWorkspaceText,
  });

  const combinedFiles = new Map<string, string>();
  if (params.repoFiles.packageJsonText !== null) {
    combinedFiles.set("package.json", params.repoFiles.packageJsonText);
  }
  if (params.repoFiles.cargoTomlText !== null) {
    combinedFiles.set("Cargo.toml", params.repoFiles.cargoTomlText);
  }
  if (params.repoFiles.pyprojectText !== null) {
    combinedFiles.set("pyproject.toml", params.repoFiles.pyprojectText);
  }
  if (params.repoFiles.jsrJsonText !== null) {
    combinedFiles.set("jsr.json", params.repoFiles.jsrJsonText);
  }
  for (const file of params.manifests) {
    combinedFiles.set(file.path, file.content);
  }

  const discovered = new Map<string, PackageSnapshot>();
  for (const [path, content] of combinedFiles) {
    const memberDir = memberDirectoryOf(path);
    if (!matchesWorkspaceGlobs(memberDir, globs)) {
      continue;
    }
    const pkg = parseManifestByPath({ content, path }, existingDl30d);
    if (pkg !== null) {
      discovered.set(packageKey(pkg.registry, pkg.name), pkg);
    }
  }

  return [...discovered.values()].toSorted((left, right) => {
    const pathOrder = left.path.localeCompare(right.path);
    return pathOrder === 0 ? left.name.localeCompare(right.name) : pathOrder;
  });
}
