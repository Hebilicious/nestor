import { Schema } from "effect";

import type { GitHubPullRequestSummary } from "./github.ts";

export const PullRequestComparison = Schema.Struct({
  files: Schema.Array(
    Schema.Struct({
      additions: Schema.Int,
      deletions: Schema.Int,
      filename: Schema.String,
      patch: Schema.optionalKey(Schema.String),
      status: Schema.String,
    })
  ),
});

const lockfiles = new Set([
  "pnpm-lock.yaml",
  "package-lock.json",
  "npm-shrinkwrap.json",
  "yarn.lock",
  "bun.lock",
  "bun.lockb",
  "deno.lock",
  "Cargo.lock",
  "uv.lock",
  "poetry.lock",
  "Pipfile.lock",
  "composer.lock",
  "Gemfile.lock",
  "go.sum",
  "Podfile.lock",
  "Package.resolved",
  "pubspec.lock",
  "mix.lock",
  "packages.lock.json",
  "gradle.lockfile",
  ".terraform.lock.hcl",
]);

export interface PrDiff {
  readonly head: string;
  readonly files: readonly string[];
  readonly additions: number;
  readonly deletions: number;
  readonly patch: string;
}

export function completeDiff(
  pr: GitHubPullRequestSummary,
  comparison: typeof PullRequestComparison.Type
): PrDiff | null {
  const paths = new Set(pr.files);
  if (paths.size !== pr.changedFiles || paths.size === 0) {
    return null;
  }
  let additions = 0;
  let deletions = 0;
  const patches: string[] = [];
  const files: string[] = [];
  let omittedAdditions = 0;
  let omittedDeletions = 0;
  for (const file of comparison.files) {
    if (
      !paths.delete(file.filename) ||
      !["added", "removed", "modified"].includes(file.status)
    ) {
      return null;
    }
    additions += file.additions;
    deletions += file.deletions;
    if (lockfiles.has(file.filename.split("/").at(-1) ?? "")) {
      omittedAdditions += file.additions;
      omittedDeletions += file.deletions;
      continue;
    }
    if (file.patch === undefined) {
      return null;
    }
    const lines = file.patch.split("\n");
    if (
      lines.filter((line) => line.startsWith("+")).length !== file.additions ||
      lines.filter((line) => line.startsWith("-")).length !== file.deletions ||
      file.additions + file.deletions === 0
    ) {
      return null;
    }
    files.push(file.filename);
    patches.push(
      `${file.status} ${JSON.stringify(file.filename)}\n${file.patch}`
    );
  }
  if (
    files.length === 0 ||
    paths.size !== 0 ||
    additions !== pr.additions ||
    deletions !== pr.deletions
  ) {
    return null;
  }
  return {
    head: pr.headRefOid,
    files,
    additions: additions - omittedAdditions,
    deletions: deletions - omittedDeletions,
    patch: patches.join("\n"),
  };
}
