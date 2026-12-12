import { isActionUpgradeCandidate } from "./action-upgrade.ts";
import type { JobKind } from "./contracts.ts";
import { hasPassingVaporPressBuildCheck, isDocsOnlyPr } from "./docs-sync.ts";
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
      readonly kind: "renovate";
      readonly outcome: "deterministic_automerge_action_upgrade";
      readonly prClass: "renovate_routine";
      readonly reason: string;
    }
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
      readonly kind: "docs" | "renovate" | "pr";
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
  "kazix",
  "kazix[bot]",
  "kazix-app",
  "kazix-app[bot]",
  "renovate",
  "renovate[bot]",
  "app/heb-release",
  "app/kazix",
  "app/kazix-app",
  "app/renovate",
]);

const INTERNAL_ASSOCIATIONS = new Set(["OWNER", "MEMBER", "COLLABORATOR"]);

const CHANGESETS_ALLOWED_BASENAMES = new Set(["package.json", "CHANGELOG.md"]);

const KAZIX_ALLOWED_BASENAMES = new Set([
  "package.json",
  "jsr.json",
  "Cargo.toml",
  "Cargo.lock",
  "pyproject.toml",
  "CHANGELOG.md",
]);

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
    authorLogin === "app/heb-release"
  );
}

export function isKazixReleaseAuthor(authorLogin: string | null): boolean {
  return (
    authorLogin === "kazix[bot]" ||
    authorLogin === "kazix" ||
    authorLogin === "app/kazix" ||
    authorLogin === "kazix-app[bot]" ||
    authorLogin === "kazix-app" ||
    authorLogin === "app/kazix-app"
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
  return /\(major\)|(?<!non[- ])\bmajor\b/u.test(lowerTitle);
}

export function isChangesetsReleasePr(pr: GitHubPullRequestSummary): boolean {
  const lowerTitle = pr.title.toLowerCase();
  return (
    isHebReleaseAuthor(pr.authorLogin) &&
    (lowerTitle.startsWith("release: version packages") ||
      pr.headRefName.startsWith("changeset-release/"))
  );
}

export function isKazixReleasePr(pr: GitHubPullRequestSummary): boolean {
  return (
    !pr.isCrossRepository &&
    (isKazixReleaseAuthor(pr.authorLogin) ||
      isHebReleaseAuthor(pr.authorLogin)) &&
    pr.headRefName.startsWith("kazix-release/")
  );
}

function hasAllowedBasename(
  filePath: string,
  allowedBasenames: ReadonlySet<string>
): boolean {
  const lastSlash = filePath.lastIndexOf("/");
  const basename = lastSlash === -1 ? filePath : filePath.slice(lastSlash + 1);
  return allowedBasenames.has(basename);
}

function isChangesetsAllowedPath(filePath: string): boolean {
  return (
    hasAllowedBasename(filePath, CHANGESETS_ALLOWED_BASENAMES) ||
    filePath.startsWith(".changeset/")
  );
}

function isKazixReleaseAllowedPath(filePath: string): boolean {
  return (
    hasAllowedBasename(filePath, KAZIX_ALLOWED_BASENAMES) ||
    filePath.startsWith(".kazix/notes/") ||
    filePath.startsWith(".kazix/releases/")
  );
}

interface ReleasePolicyRule {
  readonly allowPath: (filePath: string) => boolean;
  readonly nonReleaseReason: string;
  readonly okReason: string;
}

const CHANGESETS_RELEASE_RULE: ReleasePolicyRule = {
  allowPath: isChangesetsAllowedPath,
  nonReleaseReason:
    "Changesets release PR touched paths outside package.json, CHANGELOG.md, and .changeset/*.",
  okReason:
    "Changesets release PR from heb-release touches only release files with green CI.",
};

const KAZIX_RELEASE_RULE: ReleasePolicyRule = {
  allowPath: isKazixReleaseAllowedPath,
  nonReleaseReason:
    "Kazix release PR touched paths outside package manifests, Cargo.lock, CHANGELOG.md, and .kazix/{notes,releases}/*.",
  okReason: "Kazix release PR touches only release files with green CI.",
};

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
  pr: GitHubPullRequestSummary,
  maxLoc: number,
  rule: ReleasePolicyRule
): DeterministicPrPolicyOutcome {
  const preconditionFailure = checkReadyPreconditions(pr, maxLoc);
  if (preconditionFailure !== null) {
    return {
      enqueueClassifier: false,
      enqueueLocalJob: false,
      kind: "release",
      outcome: "needs_review",
      prClass: "release",
      reason: preconditionFailure,
    };
  }
  const onlyReleasePaths =
    pr.files.length > 0 && pr.files.every(rule.allowPath);
  if (!onlyReleasePaths) {
    return {
      enqueueClassifier: false,
      enqueueLocalJob: false,
      kind: "release",
      outcome: "needs_review",
      prClass: "release",
      reason: rule.nonReleaseReason,
    };
  }
  return {
    enqueueClassifier: false,
    enqueueLocalJob: false,
    kind: "release",
    outcome: "deterministic_automerge_release",
    prClass: "release",
    reason: rule.okReason,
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
  if (
    pr.verifiedActionUpgradeHead === pr.headRefOid &&
    isActionUpgradeCandidate(pr) &&
    pr.additions + pr.deletions <= maxLoc
  ) {
    return {
      enqueueClassifier: false,
      enqueueLocalJob: false,
      kind: "renovate",
      outcome: "deterministic_automerge_action_upgrade",
      prClass: "renovate_routine",
      reason: "Verified GitHub Actions version upgrades with green CI.",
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

function isDocumentationPr(pr: GitHubPullRequestSummary): boolean {
  if (isDocsOnlyPr(pr.files)) {
    return true;
  }
  return pr.labels.some((label) => {
    const lower = label.toLowerCase();
    return lower === "docs" || lower === "vaporpress";
  });
}

/**
 * Evaluate deterministic PR merge/review policy rules BEFORE invoking System One DecisionClassifier.
 * Enforces single merge authority (`prd/nestor.md §7`), hard remote-only isolation for external
 * contributor PRs, sensitive-path / LOC limits, VaporPress build checks on docs PRs, and deterministic release checks.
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

  if (isKazixReleasePr(pr)) {
    return evaluateReleasePrPolicy(pr, options.maxLoc, KAZIX_RELEASE_RULE);
  }

  if (isChangesetsReleasePr(pr)) {
    return evaluateReleasePrPolicy(pr, options.maxLoc, CHANGESETS_RELEASE_RULE);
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

  const isDocsPr = isDocumentationPr(pr);
  const kind: "docs" | "pr" = isDocsPr ? "docs" : "pr";
  if (isDocsPr && !hasPassingVaporPressBuildCheck(pr)) {
    return {
      enqueueClassifier: false,
      enqueueLocalJob: false,
      kind: "docs",
      outcome: "needs_review",
      prClass: "agent",
      reason:
        "Docs PR requires a passing VaporPress site build check before auto-merge.",
    };
  }

  if (!options.crossModelReviewApproved) {
    return {
      enqueueClassifier: false,
      enqueueLocalJob: false,
      kind,
      outcome: "needs_review",
      prClass: "agent",
      reason: "Awaiting completed cross-model review approval before merge.",
    };
  }

  return {
    enqueueClassifier: true,
    enqueueLocalJob: false,
    kind,
    outcome: "classify",
    prClass: "agent",
    reason: isDocsPr
      ? "Cross-model reviewed docs PR passed VaporPress build check and preconditions."
      : "Cross-model reviewed agent PR passed deterministic preconditions.",
  };
}
