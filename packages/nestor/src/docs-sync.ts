import type { GitHubPullRequestSummary } from "./github.ts";

const DOCS_PREFIXES = [
  "docs/",
  "apps/docs/",
  "website/",
  ".vaporpress/",
] as const;

const VAPORPRESS_BUILD_CHECK_PATTERN =
  /vaporpress|docs[-_:\s/]*build|build[-_:\s/]*docs|site[-_:\s/]*build/iu;

/** Return true when a repository path belongs to documentation or VaporPress site config. */
export function isDocsFilePath(filePath: string): boolean {
  const normalized = filePath.replaceAll("\\", "/").toLowerCase();
  if (DOCS_PREFIXES.some((prefix) => normalized.startsWith(prefix))) {
    return true;
  }
  const lastSlash = normalized.lastIndexOf("/");
  const basename =
    lastSlash === -1 ? normalized : normalized.slice(lastSlash + 1);
  if (basename.startsWith("vaporpress.config.")) {
    return true;
  }
  return basename.endsWith(".md") || basename.endsWith(".mdx");
}

/** Return true when every changed file in a PR is a documentation or VaporPress path. */
export function isDocsOnlyPr(files: readonly string[]): boolean {
  return files.length > 0 && files.every(isDocsFilePath);
}

/** Match CI check names that verify VaporPress documentation site builds. */
export function isVaporPressBuildCheckName(name: string): boolean {
  return VAPORPRESS_BUILD_CHECK_PATTERN.test(name);
}

/**
 * Verify that an internal documentation PR has a passing rollup AND at least one
 * passing VaporPress / docs build check context before opening or auto-merging.
 */
export function hasPassingVaporPressBuildCheck(
  pr: GitHubPullRequestSummary
): boolean {
  if (pr.checksState !== "SUCCESS") {
    return false;
  }
  return pr.checkContexts.some(
    (context) =>
      isVaporPressBuildCheckName(context.name) &&
      (context.conclusion === "SUCCESS" || context.state === "SUCCESS")
  );
}

export function buildDocsCheckIdempotencyKey(
  repo: string,
  prNumber: number,
  mergeCommitOid: string
): string {
  return `${repo}:docs-check:${String(prNumber)}:${mergeCommitOid}`;
}

export function buildDocsSyncIdempotencyKey(
  targetRepo: string,
  sourceRepo: string,
  prNumber: number,
  mergeCommitOid: string
): string {
  return `${targetRepo}:docs-sync:${sourceRepo}#${String(prNumber)}:${mergeCommitOid}`;
}
