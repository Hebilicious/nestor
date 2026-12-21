import type { JobKind } from "./contracts.ts";
import {
  hasPassingVaporPressBuildCheck,
  isDocsOnlyPr,
  isVaporPressSitePath,
} from "./docs-sync.ts";
import type { GitHubPullRequestSummary } from "./github.ts";

export type PullRequestClass =
  | "external"
  | "owner"
  | "renovate_security"
  | "renovate_major"
  | "renovate_routine"
  | "release"
  | "agent";

export const NESTOR_BRANCH_PREFIX = "nestor/";
export const NESTOR_PR_LABEL = "nestor";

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
      readonly kind: "pr";
      readonly outcome: "owner_ignored";
      readonly prClass: "owner";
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
      readonly diff: NonNullable<GitHubPullRequestSummary["diff"]>;
      readonly prClass: "renovate_routine" | "renovate_major" | "agent";
      readonly reason: string;
    };

export interface PolicyEvaluationOptions {
  readonly crossModelReviewApproved: boolean;
  readonly requiresVaporPressBuildCheck?: boolean;
  readonly trackedByNestorLedger?: boolean;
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

export function checkReadyPreconditions(
  pr: GitHubPullRequestSummary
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
    return "Pull request touches sensitive auth, crypto, security or secret paths.";
  }
  return null;
}

export function isNestorOwnedBranchOrLabel(pr: {
  readonly headRefName: string;
  readonly labels: readonly string[];
}): boolean {
  if (pr.headRefName.toLowerCase().startsWith(NESTOR_BRANCH_PREFIX)) {
    return true;
  }
  return pr.labels.some((label) => label.toLowerCase() === NESTOR_PR_LABEL);
}

export function shouldFetchPrDiff(
  pr: GitHubPullRequestSummary,
  options?: { readonly trackedByNestorLedger?: boolean }
): boolean {
  return (
    checkReadyPreconditions(pr) === null &&
    pr.files.length === pr.changedFiles &&
    !isExternalContributorPr(pr) &&
    !isRenovateSecurityPr(pr) &&
    !isKazixReleasePr(pr) &&
    !isChangesetsReleasePr(pr) &&
    (isRenovateAuthor(pr.authorLogin) ||
      isNestorOwnedBranchOrLabel(pr) ||
      options?.trackedByNestorLedger === true)
  );
}

function evaluateReleasePrPolicy(
  pr: GitHubPullRequestSummary,
  rule: ReleasePolicyRule
): DeterministicPrPolicyOutcome {
  const preconditionFailure =
    checkReadyPreconditions(pr) ??
    (pr.files.some((path) => path.startsWith(".github/workflows/"))
      ? "Release touches workflow files."
      : null);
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
  pr: GitHubPullRequestSummary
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
  const prClass = isRenovateMajorPr(pr) ? "renovate_major" : "renovate_routine";
  const failure = checkReadyPreconditions(pr);
  if (failure !== null || pr.diff?.head !== pr.headRefOid) {
    return {
      enqueueClassifier: false,
      enqueueLocalJob: false,
      kind: "renovate",
      outcome: "needs_review",
      prClass,
      reason: failure ?? "Complete diff unavailable for this revision.",
    };
  }
  return {
    enqueueClassifier: true,
    enqueueLocalJob: false,
    kind: "renovate",
    outcome: "classify",
    prClass,
    diff: pr.diff,
    reason: "Renovate PR ready for diff classification.",
  };
}

function shouldRequireVaporPressBuildCheck(
  pr: GitHubPullRequestSummary,
  options: PolicyEvaluationOptions
): boolean {
  if (options.requiresVaporPressBuildCheck === true) {
    return true;
  }
  if (pr.files.some(isVaporPressSitePath)) {
    return true;
  }
  return pr.labels.some((label) => label.toLowerCase() === "vaporpress");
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
    return evaluateReleasePrPolicy(pr, KAZIX_RELEASE_RULE);
  }

  if (isChangesetsReleasePr(pr)) {
    return evaluateReleasePrPolicy(pr, CHANGESETS_RELEASE_RULE);
  }

  if (isRenovateAuthor(pr.authorLogin)) {
    return evaluateRenovatePrPolicy(pr);
  }

  if (
    !isNestorOwnedBranchOrLabel(pr) &&
    options.trackedByNestorLedger !== true
  ) {
    return {
      enqueueClassifier: false,
      enqueueLocalJob: false,
      kind: "pr",
      outcome: "owner_ignored",
      prClass: "owner",
      reason: "Owner-authored PR outside Nestor maintenance scope (ignored).",
    };
  }

  const preconditionFailure = checkReadyPreconditions(pr);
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
  if (
    isDocsPr &&
    shouldRequireVaporPressBuildCheck(pr, options) &&
    !hasPassingVaporPressBuildCheck(pr)
  ) {
    return {
      enqueueClassifier: false,
      enqueueLocalJob: false,
      kind: "pr",
      outcome: "needs_review",
      prClass: "agent",
      reason:
        "Docs PR requires a passing VaporPress site build check before auto-merge.",
    };
  }

  if (!options.crossModelReviewApproved || pr.diff?.head !== pr.headRefOid) {
    return {
      enqueueClassifier: false,
      enqueueLocalJob: false,
      kind: "pr",
      outcome: "needs_review",
      prClass: "agent",
      reason: options.crossModelReviewApproved
        ? "Complete diff unavailable for this revision."
        : "Awaiting completed cross-model review approval before merge.",
    };
  }

  return {
    enqueueClassifier: true,
    diff: pr.diff,
    enqueueLocalJob: false,
    kind: "pr",
    outcome: "classify",
    prClass: "agent",
    reason: isDocsPr
      ? "Cross-model reviewed docs PR passed VaporPress build check and preconditions."
      : "Cross-model reviewed agent PR passed deterministic preconditions.",
  };
}
