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

// BOUNDARY: Untrusted repository package.json manifest decoded via Effect Schema.
const PackageManifestSchema = Schema.fromJsonString(
  Schema.Struct({
    name: Schema.String,
    private: Schema.optionalKey(Schema.Boolean),
    version: Schema.optionalKey(Schema.String),
    workspaces: Schema.optionalKey(
      Schema.Union([
        Schema.Array(Schema.String),
        Schema.Struct({ packages: Schema.Array(Schema.String) }),
      ])
    ),
  })
);
const decodePackageManifest = Schema.decodeUnknownOption(PackageManifestSchema);

// BOUNDARY: Untrusted repository jsr.json manifest decoded via Effect Schema.
const JsrManifestSchema = Schema.fromJsonString(
  Schema.Struct({
    name: Schema.String,
    version: Schema.optionalKey(Schema.String),
  })
);
const decodeJsrManifest = Schema.decodeUnknownOption(JsrManifestSchema);

function extractTomlSectionBody(content: string, section: string): string {
  const escaped = section.replaceAll(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  const lines = content.split("\n");
  const sectionHeader = new RegExp(`^\\s*\\[${escaped}\\]\\s*(?:#.*)?$`, "u");
  const nextHeader = /^\s*\[/u;
  const collected: string[] = [];
  let inSection = false;

  for (const line of lines) {
    if (sectionHeader.test(line)) {
      inSection = true;
      continue;
    }
    if (inSection) {
      if (nextHeader.test(line)) {
        break;
      }
      collected.push(line);
    }
  }
  return collected.join("\n");
}

function extractTomlSectionStringField(
  content: string,
  section: string,
  key: string
): string | null {
  const body = extractTomlSectionBody(content, section);
  if (body.length === 0) {
    return null;
  }
  const escapedKey = key.replaceAll(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  const match = new RegExp(
    `^\\s*${escapedKey}\\s*=\\s*"(?<value>[^"]+)"`,
    "mu"
  ).exec(body);
  return match?.groups?.value ?? null;
}

function parseCargoWorkspaceMembers(content: string | null): readonly string[] {
  if (content === null) {
    return [];
  }
  const body = extractTomlSectionBody(content, "workspace");
  if (body.length === 0) {
    return [];
  }
  const blockMatch = /members\s*=\s*\[(?<items>[\s\S]*?)\]/u.exec(body);
  if (blockMatch?.groups?.items === undefined) {
    return [];
  }
  const members = new Set<string>();
  for (const match of blockMatch.groups.items.matchAll(/"(?<item>[^"]+)"/gu)) {
    const raw = match.groups?.item;
    if (raw !== undefined) {
      members.add(raw.replace(/^\.\//u, ""));
    }
  }
  return [...members];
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
  const name = extractTomlSectionStringField(content, "package", "name");
  if (name === null) {
    return null;
  }
  const version =
    extractTomlSectionStringField(content, "package", "version") ?? "0.0.0";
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
  const name =
    extractTomlSectionStringField(content, "project", "name") ??
    extractTomlSectionStringField(content, "tool.poetry", "name");
  if (name === null) {
    return null;
  }
  const version =
    extractTomlSectionStringField(content, "project", "version") ??
    extractTomlSectionStringField(content, "tool.poetry", "version") ??
    "0.0.0";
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

function parsePackageJsonWorkspaces(
  packageJsonText: string | null | undefined
): readonly string[] {
  if (packageJsonText === null || packageJsonText === undefined) {
    return [];
  }
  const parsed = decodePackageManifest(packageJsonText);
  if (Option.isNone(parsed) || parsed.value.workspaces === undefined) {
    return [];
  }
  const { workspaces } = parsed.value;
  const list: readonly string[] =
    "packages" in workspaces ? workspaces.packages : workspaces;
  return list.map((entry) => entry.replace(/^\.\//u, ""));
}

/** Extract configured JS/TS workspace glob patterns from `.moon/workspace.yml`, `pnpm-workspace.yaml`, and root `package.json`. */
export function parseWorkspacePatterns(params: {
  readonly moonWorkspaceText: string | null;
  readonly packageJsonText?: string | null;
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
  for (const entry of parsePackageJsonWorkspaces(params.packageJsonText)) {
    patterns.add(entry);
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

function manifestMatchesGlobs(
  filePath: string,
  jsGlobs: readonly string[],
  cargoGlobs: readonly string[]
): boolean {
  const memberDir = memberDirectoryOf(filePath);
  if (filePath === "Cargo.toml" || filePath.endsWith("/Cargo.toml")) {
    return matchesWorkspaceGlobs(memberDir, cargoGlobs);
  }
  if (filePath === "pyproject.toml" || filePath.endsWith("/pyproject.toml")) {
    return true;
  }
  return matchesWorkspaceGlobs(memberDir, jsGlobs);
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
 * Discover publishable packages across single-package and mixed Moonrepo/pnpm/npm/Cargo/PyPI/JSR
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

  const jsGlobs = parseWorkspacePatterns({
    moonWorkspaceText:
      combinedFiles.get(".moon/workspace.yml") ??
      params.repoFiles.moonWorkspaceText,
    packageJsonText:
      combinedFiles.get("package.json") ?? params.repoFiles.packageJsonText,
    pnpmWorkspaceText:
      combinedFiles.get("pnpm-workspace.yaml") ??
      params.repoFiles.pnpmWorkspaceText,
  });
  const cargoGlobs = parseCargoWorkspaceMembers(
    combinedFiles.get("Cargo.toml") ?? params.repoFiles.cargoTomlText
  );

  const discovered = new Map<string, PackageSnapshot>();
  for (const [path, content] of combinedFiles) {
    if (!manifestMatchesGlobs(path, jsGlobs, cargoGlobs)) {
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
