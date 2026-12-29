import {
  DEFAULT_CONVENTIONS_CONFIG,
  DOCS_TOOL_PRESETS,
} from "./conventions.ts";
import type { DocsConventionsConfig } from "./conventions.ts";
import type { GitHubPullRequestSummary } from "./github.ts";

const AGENT_CONFIG_PREFIXES = [".agents/", ".claude/"] as const;
const AGENT_CONFIG_BASENAMES = new Set(["agents.md", "claude.md"]);

function normalizeFilePath(filePath: string): string {
  return filePath.replaceAll("\\", "/").toLowerCase();
}

function fileBasename(normalizedPath: string): string {
  const lastSlash = normalizedPath.lastIndexOf("/");
  return lastSlash === -1
    ? normalizedPath
    : normalizedPath.slice(lastSlash + 1);
}

function isAgentGuideOrSkillPath(normalizedPath: string): boolean {
  if (
    AGENT_CONFIG_PREFIXES.some((prefix) => normalizedPath.startsWith(prefix))
  ) {
    return true;
  }
  return AGENT_CONFIG_BASENAMES.has(fileBasename(normalizedPath));
}

function buildDocsCheckRegex(docs: DocsConventionsConfig): RegExp | null {
  if (docs.buildCheckPattern === null) {
    return null;
  }
  try {
    return new RegExp(docs.buildCheckPattern, "iu");
  } catch {
    return null;
  }
}

/** Return true when a path belongs to a configured documentation site directory or config. */
export function isDocsSitePath(
  filePath: string,
  docs: DocsConventionsConfig = DEFAULT_CONVENTIONS_CONFIG.docs
): boolean {
  const normalized = normalizeFilePath(filePath);
  if (
    docs.pathPrefixes.some((prefix) =>
      normalized.startsWith(prefix.toLowerCase())
    )
  ) {
    return true;
  }
  if (docs.configBasenamePrefix !== null) {
    return fileBasename(normalized).startsWith(
      docs.configBasenamePrefix.toLowerCase()
    );
  }
  return false;
}

/** Return true when a path belongs to a VaporPress/documentation site directory or config. */
export function isVaporPressSitePath(
  filePath: string,
  docs: DocsConventionsConfig = DOCS_TOOL_PRESETS.vaporpress
): boolean {
  return isDocsSitePath(filePath, docs);
}

/** Return true when a repository path belongs to user documentation or docs site config. */
export function isDocsFilePath(
  filePath: string,
  docs: DocsConventionsConfig = DEFAULT_CONVENTIONS_CONFIG.docs
): boolean {
  const normalized = normalizeFilePath(filePath);
  if (isAgentGuideOrSkillPath(normalized)) {
    return false;
  }
  if (isDocsSitePath(normalized, docs)) {
    return true;
  }
  const basename = fileBasename(normalized);
  return basename.endsWith(".md") || basename.endsWith(".mdx");
}

/** Return true when every changed file in a PR is a documentation or docs-site path. */
export function isDocsOnlyPr(
  files: readonly string[],
  docs: DocsConventionsConfig = DEFAULT_CONVENTIONS_CONFIG.docs
): boolean {
  return files.length > 0 && files.every((file) => isDocsFilePath(file, docs));
}

/** Match CI check names that verify documentation site builds. */
export function isDocsBuildCheckName(
  name: string,
  docs: DocsConventionsConfig = DEFAULT_CONVENTIONS_CONFIG.docs
): boolean {
  const pattern = buildDocsCheckRegex(docs);
  return pattern !== null && pattern.test(name);
}

/** Match CI check names that verify VaporPress documentation site builds. */
export function isVaporPressBuildCheckName(
  name: string,
  docs: DocsConventionsConfig = DOCS_TOOL_PRESETS.vaporpress
): boolean {
  return isDocsBuildCheckName(name, docs);
}

/**
 * Verify that an internal documentation PR has a passing rollup AND at least one
 * passing documentation build check context before opening or auto-merging.
 */
export function hasPassingDocsBuildCheck(
  pr: GitHubPullRequestSummary,
  docs: DocsConventionsConfig = DEFAULT_CONVENTIONS_CONFIG.docs
): boolean {
  if (docs.tool === "none" || docs.buildCheckPattern === null) {
    return pr.checksState === "SUCCESS";
  }
  if (pr.checksState !== "SUCCESS") {
    return false;
  }
  return pr.checkContexts.some(
    (context) =>
      isDocsBuildCheckName(context.name, docs) &&
      (context.conclusion === "SUCCESS" || context.state === "SUCCESS")
  );
}

/** Alias preserving existing callers checking VaporPress docs builds. */
export function hasPassingVaporPressBuildCheck(
  pr: GitHubPullRequestSummary,
  docs: DocsConventionsConfig = DOCS_TOOL_PRESETS.vaporpress
): boolean {
  return hasPassingDocsBuildCheck(pr, docs);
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
