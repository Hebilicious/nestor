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

export function completeDiff(
  pr: GitHubPullRequestSummary,
  comparison: typeof PullRequestComparison.Type
) {
  const paths = new Set(pr.files);
  if (paths.size !== pr.changedFiles || paths.size === 0) {
    return null;
  }
  let additions = 0;
  let deletions = 0;
  const patches: string[] = [];
  for (const file of comparison.files) {
    if (
      !paths.delete(file.filename) ||
      file.patch === undefined ||
      !["added", "removed", "modified"].includes(file.status)
    ) {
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
    additions += file.additions;
    deletions += file.deletions;
    patches.push(
      `${file.status} ${JSON.stringify(file.filename)}\n${file.patch}`
    );
  }
  if (
    paths.size !== 0 ||
    additions !== pr.additions ||
    deletions !== pr.deletions
  ) {
    return null;
  }
  return { head: pr.headRefOid, patch: patches.join("\n") };
}
