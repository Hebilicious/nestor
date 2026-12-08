import type { JobKind } from "./contracts.ts";
import type { GitHubPullRequestSummary } from "./github.ts";

export type PullRequestClass =
  | "external"
  | "renovate_security"
  | "renovate_major"
  | "renovate_routine"
  | "release"
  | "agent";

export type DeterministicPrPolicyOutcome =
  | {
      readonly enqueueClassifier: false;
      readonly enqueueLocalJob: false;
      readonly kind: JobKind;
      readonly outcome: "external_needs_review";
      readonly prClass: "external";
      readonly reason: string;
    }
  | {
      readonly enqueueClassifier: false;
      readonly enqueueLocalJob: false;
      readonly kind: "renovate";
      readonly outcome: "renovate_owns_security";
      readonly prClass: "renovate_security";
      readonly reason: string;
    }
  | {
      readonly enqueueClassifier: false;
      readonly enqueueLocalJob: false;
      readonly kind: "release";
      readonly outcome: "deterministic_automerge_release";
      readonly prClass: "release";
      readonly reason: string;
    }
  | {
      readonly enqueueClassifier: false;
      readonly enqueueLocalJob: false;
      readonly kind: JobKind;
      readonly outcome: "needs_review";
      readonly prClass: PullRequestClass;
      readonly reason: string;
    }
  | {
      readonly enqueueClassifier: true;
      readonly enqueueLocalJob: false;
      readonly kind: "renovate" | "pr";
      readonly outcome: "classify";
      readonly prClass: "renovate_routine" | "agent";
      readonly reason: string;
    };

export interface PolicyEvaluationOptions {
  readonly crossModelReviewApproved: boolean;
  readonly maxLoc: number;
}

const KNOWN_INTERNAL_ACCOUNTS = new Set([
  "Hebilicious",
  "heb-release",
  "heb-release[bot]",
  "renovate",
  "renovate[bot]",
  "app/heb-release",
  "app/renovate",
]);

const INTERNAL_ASSOCIATIONS = new Set(["OWNER", "MEMBER", "COLLABORATOR"]);

const RELEASE_ALLOWED_PATHS = new Set(["package.json", "CHANGELOG.md"]);

const SENSITIVE_PATH_PATTERNS = [
  /^\.github\/workflows\//u,
  /^\/?\.github\/workflows\//u,
  /(?:^|\/)auth(?:\/|\.|-|$)/u,
  /(?:^|\/)crypto(?:\/|\.|-|$)/u,
  /(?:^|\/)secrets?(?:\/|\.|-|$)/u,
  /(?:^|\/)security(?:\/|\.|-|$)/u,
  /(?:^|\/)\.env(?:\.|$)/u,
];

export function isSensitiveFilePath(filePath: string): boolean {
  return SENSITIVE_PATH_PATTERNS.some((pattern) => pattern.test(filePath));
}

export function isRenovateAuthor(authorLogin: string | null): boolean {
  return (
    authorLogin === "renovate[bot]" ||
    authorLogin === "renovate" ||
    authorLogin === "app/renovate"
  );
}

export function isHebReleaseAuthor(authorLogin: string | null): boolean {
  return (
    authorLogin === "heb-release[bot]" ||
    authorLogin === "heb-release" ||
    authorLogin === "app/heb-release" ||
    authorLogin === "Hebilicious"
  );
}

export function isExternalContributorPr(pr: GitHubPullRequestSummary): boolean {
  if (pr.isCrossRepository) {
    return true;
  }
  const author = pr.authorLogin;
  if (author !== null && KNOWN_INTERNAL_ACCOUNTS.has(author)) {
    return false;
  }
  return !INTERNAL_ASSOCIATIONS.has(pr.authorAssociation);
}

export function isRenovateSecurityPr(pr: GitHubPullRequestSummary): boolean {
  if (!isRenovateAuthor(pr.authorLogin)) {
    return false;
  }
  const hasSecurityLabel = pr.labels.some((label) => {
    const lower = label.toLowerCase();
    return lower === "security" || lower === "vulnerability";
  });
  if (hasSecurityLabel) {
    return true;
  }
  const combined = `${pr.title}\n${pr.body}`.toLowerCase();
  return (
    combined.includes("vulnerability alert") ||
    combined.includes("security advisory")
  );
}

export function isRenovateMajorPr(pr: GitHubPullRequestSummary): boolean {
  if (!isRenovateAuthor(pr.authorLogin)) {
    return false;
  }
  const hasMajorLabel = pr.labels.some(
    (label) => label.toLowerCase() === "major"
  );
  if (hasMajorLabel) {
    return true;
  }
  const lowerTitle = pr.title.toLowerCase();
  return (
    lowerTitle.includes("major update") ||
    /\(major\)|\bmajor\b/u.test(lowerTitle)
  );
}

export function isChangesetsReleasePr(pr: GitHubPullRequestSummary): boolean {
  const lowerTitle = pr.title.toLowerCase();
  return (
    isHebReleaseAuthor(pr.authorLogin) &&
    (lowerTitle.startsWith("release: version packages") ||
      pr.headRefName.startsWith("changeset-release/"))
  );
}

function isReleaseAllowedPath(filePath: string): boolean {
  if (
    RELEASE_ALLOWED_PATHS.has(filePath) ||
    filePath.endsWith("/package.json") ||
    filePath.endsWith("/CHANGELOG.md")
  ) {
    return true;
  }
  return filePath.startsWith(".changeset/");
}

function checkReadyPreconditions(
  pr: GitHubPullRequestSummary,
  maxLoc: number
): string | null {
  if (pr.isDraft) {
    return "Pull request is still a draft.";
  }
  if (pr.checksState !== "SUCCESS") {
    return `CI status check rollup is "${pr.checksState ?? "NONE"}", expected SUCCESS.`;
  }
  if (pr.mergeable !== "MERGEABLE") {
    return `Pull request mergeable state is "${pr.mergeable}", expected MERGEABLE.`;
  }
  if (pr.hasUnresolvedReviewThreads) {
    return "Pull request still has unresolved review threads.";
  }
  if (pr.files.some(isSensitiveFilePath)) {
    return "Pull request touches sensitive workflow, auth, crypto, or secret paths.";
  }
  const totalLoc = pr.additions + pr.deletions;
  if (totalLoc > maxLoc) {
    return `Pull request changes ${totalLoc} LOC, exceeding max_loc=${maxLoc}.`;
  }
  return null;
}

function evaluateReleasePrPolicy(
  pr: GitHubPullRequestSummary
): DeterministicPrPolicyOutcome {
  if (pr.isDraft) {
    return {
      enqueueClassifier: false,
      enqueueLocalJob: false,
      kind: "release",
      outcome: "needs_review",
      prClass: "release",
      reason: "Changesets release PR is still a draft.",
    };
  }
  if (pr.checksState !== "SUCCESS" || pr.mergeable !== "MERGEABLE") {
    return {
      enqueueClassifier: false,
      enqueueLocalJob: false,
      kind: "release",
      outcome: "needs_review",
      prClass: "release",
      reason: `Release PR checks=${pr.checksState ?? "NONE"}, mergeable=${pr.mergeable}.`,
    };
  }
  if (pr.hasUnresolvedReviewThreads) {
    return {
      enqueueClassifier: false,
      enqueueLocalJob: false,
      kind: "release",
      outcome: "needs_review",
      prClass: "release",
      reason: "Release PR has unresolved review threads.",
    };
  }
  const onlyReleasePaths =
    pr.files.length > 0 && pr.files.every(isReleaseAllowedPath);
  if (!onlyReleasePaths) {
    return {
      enqueueClassifier: false,
      enqueueLocalJob: false,
      kind: "release",
      outcome: "needs_review",
      prClass: "release",
      reason:
        "Changesets release PR touched paths outside package.json, CHANGELOG.md, and .changeset/*.",
    };
  }
  return {
    enqueueClassifier: false,
    enqueueLocalJob: false,
    kind: "release",
    outcome: "deterministic_automerge_release",
    prClass: "release",
    reason:
      "Changesets release PR from heb-release touches only release files with green CI.",
  };
}

function evaluateRenovatePrPolicy(
  pr: GitHubPullRequestSummary,
  maxLoc: number
): DeterministicPrPolicyOutcome {
  if (isRenovateSecurityPr(pr)) {
    return {
      enqueueClassifier: false,
      enqueueLocalJob: false,
      kind: "renovate",
      outcome: "renovate_owns_security",
      prClass: "renovate_security",
      reason:
        "Renovate owns vulnerabilityAlerts auto-merge directly (single merge authority).",
    };
  }
  if (isRenovateMajorPr(pr)) {
    return {
      enqueueClassifier: false,
      enqueueLocalJob: false,
      kind: "renovate",
      outcome: "needs_review",
      prClass: "renovate_major",
      reason: "Major Renovate update requires human review.",
    };
  }
  const preconditionFailure = checkReadyPreconditions(pr, maxLoc);
  if (preconditionFailure !== null) {
    return {
      enqueueClassifier: false,
      enqueueLocalJob: false,
      kind: "renovate",
      outcome: "needs_review",
      prClass: "renovate_routine",
      reason: preconditionFailure,
    };
  }
  return {
    enqueueClassifier: true,
    enqueueLocalJob: false,
    kind: "renovate",
    outcome: "classify",
    prClass: "renovate_routine",
    reason: "Routine Renovate PR passed deterministic preconditions.",
  };
}

/**
 * Evaluate deterministic PR merge/review policy rules BEFORE invoking System One DecisionClassifier.
 * Enforces single merge authority (`prd/nestor.md §7`), hard remote-only isolation for external
 * contributor PRs, sensitive-path / LOC limits, and deterministic Changesets release checks.
 */
export function evaluatePullRequestPolicy(
  pr: GitHubPullRequestSummary,
  options: PolicyEvaluationOptions
): DeterministicPrPolicyOutcome {
  if (isExternalContributorPr(pr)) {
    return {
      enqueueClassifier: false,
      enqueueLocalJob: false,
      kind: "pr",
      outcome: "external_needs_review",
      prClass: "external",
      reason:
        "External contributor PR never executes locally and requires human review in digest.",
    };
  }

  if (isChangesetsReleasePr(pr)) {
    return evaluateReleasePrPolicy(pr);
  }

  if (isRenovateAuthor(pr.authorLogin)) {
    return evaluateRenovatePrPolicy(pr, options.maxLoc);
  }

  const preconditionFailure = checkReadyPreconditions(pr, options.maxLoc);
  if (preconditionFailure !== null) {
    return {
      enqueueClassifier: false,
      enqueueLocalJob: false,
      kind: "pr",
      outcome: "needs_review",
      prClass: "agent",
      reason: preconditionFailure,
    };
  }

  if (!options.crossModelReviewApproved) {
    return {
      enqueueClassifier: false,
      enqueueLocalJob: false,
      kind: "pr",
      outcome: "needs_review",
      prClass: "agent",
      reason: "Awaiting completed cross-model review approval before merge.",
    };
  }

  return {
    enqueueClassifier: true,
    enqueueLocalJob: false,
    kind: "pr",
    outcome: "classify",
    prClass: "agent",
    reason: "Cross-model reviewed agent PR passed deterministic preconditions.",
  };
}
