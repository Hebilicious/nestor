import { Schema } from "effect";

import type { GitHubPullRequestSummary } from "./github.ts";

export const CheckoutComparison = Schema.Struct({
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
const checkout =
  /^(?<prefix> +(?:- +)?uses: +actions\/checkout@v)(?<version>\d{1,6}(?:\.\d{1,6}){0,2})$/u;

export function checkoutCandidate(pr: GitHubPullRequestSummary): boolean {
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
  file: (typeof CheckoutComparison.Type)["files"][number]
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
    const next = lines[i + 1] ?? "";
    const before = checkout.exec(line.slice(1))?.groups;
    const after = checkout.exec(next.slice(1))?.groups;
    if (
      !next.startsWith("+") ||
      before?.version === undefined ||
      after?.version === undefined ||
      before.prefix !== after.prefix ||
      before.version.localeCompare(after.version, "en", { numeric: true }) >= 0
    ) {
      return false;
    }
    upgrades += 1;
    i += 1;
  }
  return upgrades === file.additions;
}

export function verifyCheckoutUpgrade(
  pr: GitHubPullRequestSummary,
  comparison: typeof CheckoutComparison.Type
): boolean {
  const { files } = comparison;
  return (
    checkoutCandidate(pr) &&
    files.length === pr.changedFiles &&
    files.every(
      (file) => pr.files.includes(file.filename) && onlyUpgrades(file)
    ) &&
    files.reduce((sum, file) => sum + file.additions, 0) === pr.additions
  );
}
