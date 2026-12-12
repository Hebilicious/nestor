import { Schema } from "effect";

import type { GitHubPullRequestSummary } from "./github.ts";

export const ActionUpgradeComparison = Schema.Struct({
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

const workflow = /^\.github\/workflows\/[^/]+\.ya?ml$/u;
const actionRef =
  /^(?<prefix> +(?:- +)?uses: +[\w-]+\/[\w.-]+(?:\/[\w-][\w.-]*)*@v?)(?<version>\d{1,6}(?:\.\d{1,6}){0,2})$/u;

function isUpgrade(removed: string, added: string): boolean {
  const before = actionRef.exec(removed.slice(1))?.groups;
  const after = actionRef.exec(added.slice(1))?.groups;
  if (
    !added.startsWith("+") ||
    before?.version === undefined ||
    after?.version === undefined ||
    before.prefix !== after.prefix
  ) {
    return false;
  }
  const oldParts = before.version.split(".").map(Number);
  const newParts = after.version.split(".").map(Number);
  if (oldParts.length !== newParts.length) {
    return false;
  }
  for (const [index, value] of oldParts.entries()) {
    const updated = newParts[index];
    if (updated !== undefined && updated !== value) {
      return updated > value;
    }
  }
  return false;
}

export function isActionUpgradeCandidate(
  pr: GitHubPullRequestSummary
): boolean {
  return (
    !pr.isCrossRepository &&
    !pr.isDraft &&
    pr.checksState === "SUCCESS" &&
    pr.mergeable === "MERGEABLE" &&
    !pr.hasUnresolvedReviewThreads &&
    pr.changedFiles > 0 &&
    pr.changedFiles === pr.files.length &&
    pr.files.every((file) => workflow.test(file)) &&
    pr.additions > 0 &&
    pr.additions === pr.deletions
  );
}

function onlyUpgrades(
  file: (typeof ActionUpgradeComparison.Type)["files"][number]
): boolean {
  if (
    file.status !== "modified" ||
    file.patch === undefined ||
    file.additions <= 0 ||
    file.additions !== file.deletions
  ) {
    return false;
  }
  const lines = file.patch.split("\n");
  let upgrades = 0;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? "";
    if (line.startsWith("+")) {
      return false;
    }
    if (!line.startsWith("-")) {
      continue;
    }
    const start = i;
    while (lines[i]?.startsWith("-") === true) {
      i += 1;
    }
    const count = i - start;
    for (let offset = 0; offset < count; offset += 1) {
      if (!isUpgrade(lines[start + offset] ?? "", lines[i + offset] ?? "")) {
        return false;
      }
    }
    upgrades += count;
    i += count - 1;
  }
  return upgrades === file.additions;
}

export function verifyActionUpgrade(
  pr: GitHubPullRequestSummary,
  comparison: typeof ActionUpgradeComparison.Type
): boolean {
  const { files } = comparison;
  return (
    isActionUpgradeCandidate(pr) &&
    files.length === pr.changedFiles &&
    files.every(
      (file) => pr.files.includes(file.filename) && onlyUpgrades(file)
    ) &&
    files.reduce((sum, file) => sum + file.additions, 0) === pr.additions
  );
}
