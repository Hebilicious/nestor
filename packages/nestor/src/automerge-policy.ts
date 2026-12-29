import type { JobKind } from "./contracts.ts";
import { DEFAULT_CONVENTIONS_CONFIG, hasMatchingLogin } from "./conventions.ts";
import type { ConventionsConfig } from "./conventions.ts";
import {
  hasPassingDocsBuildCheck,
  isDocsOnlyPr,
  isDocsSitePath,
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
  readonly conventions?: ConventionsConfig;
  readonly crossModelReviewApproved: boolean;
  readonly requiresVaporPressBuildCheck?: boolean;
  readonly trackedByNestorLedger?: boolean;
}

const INTERNAL_ASSOCIATIONS = new Set(["OWNER", "MEMBER", "COLLABORATOR"]);

const CHANGESETS_ALLOWED_BASENAMES = new Set(["package.json", "CHANGELOG.md"]);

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

export function isConfiguredReleaseAuthor(
  authorLogin: string | null,
  conventions: ConventionsConfig = DEFAULT_CONVENTIONS_CONFIG
): boolean {
  if (authorLogin === null) {
    return false;
  }
  return hasMatchingLogin(authorLogin, conventions.release.botLogins);
}

function isKnownInternalAccount(
  authorLogin: string | null,
  conventions: ConventionsConfig
): boolean {
  if (authorLogin === null) {
    return false;
  }
  return (
    isRenovateAuthor(authorLogin) ||
    isConfiguredReleaseAuthor(authorLogin, conventions) ||
    hasMatchingLogin(authorLogin, conventions.trustedIssueBots) ||
    hasMatchingLogin(authorLogin, conventions.internalAccounts)
  );
}

export function isExternalContributorPr(
  pr: GitHubPullRequestSummary,
  conventions: ConventionsConfig = DEFAULT_CONVENTIONS_CONFIG
): boolean {
  if (pr.isCrossRepository) {
    return true;
  }
  if (isKnownInternalAccount(pr.authorLogin, conventions)) {
    return false;
  }
  if (isBotActor(pr.authorLogin, pr.authorIsBot)) {
    return true;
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

export function isBotActor(
  login: string | null,
  authorIsBot?: boolean
): boolean {
  if (authorIsBot === true) {
    return true;
  }
  if (login === null) {
    return false;
  }
  const lowered = login.toLowerCase();
  return lowered.endsWith("[bot]") || lowered.startsWith("app/");
}

export function isChangesetsReleasePr(
  pr: GitHubPullRequestSummary,
  conventions: ConventionsConfig = DEFAULT_CONVENTIONS_CONFIG
): boolean {
  if (
    pr.isCrossRepository ||
    !conventions.release.allowLegacyChangesets ||
    !isConfiguredReleaseAuthor(pr.authorLogin, conventions)
  ) {
    return false;
  }
  if (pr.headRefName.startsWith("changeset-release/")) {
    return true;
  }
  const lowerTitle = pr.title.toLowerCase();
  return (
    lowerTitle.startsWith("release: version packages") ||
    lowerTitle === "version packages"
  );
}

export function isKazixReleasePr(
  pr: GitHubPullRequestSummary,
  conventions: ConventionsConfig = DEFAULT_CONVENTIONS_CONFIG
): boolean {
  if (
    pr.isCrossRepository ||
    !isConfiguredReleaseAuthor(pr.authorLogin, conventions)
  ) {
    return false;
  }
  return conventions.release.branchPrefixes.some((prefix) =>
    pr.headRefName.startsWith(prefix)
  );
}

export function isConfiguredReleasePr(
  pr: GitHubPullRequestSummary,
  conventions: ConventionsConfig = DEFAULT_CONVENTIONS_CONFIG
): boolean {
  if (pr.isCrossRepository || conventions.release.tool === "none") {
    return false;
  }
  if (conventions.release.tool === "kazix") {
    return isKazixReleasePr(pr, conventions);
  }
  if (
    conventions.release.branchPrefixes.length === 0 &&
    conventions.release.titlePrefixes.length === 0
  ) {
    return false;
  }
  if (!isConfiguredReleaseAuthor(pr.authorLogin, conventions)) {
    return false;
  }
  if (
    conventions.release.branchPrefixes.some(
      (prefix) => prefix.trim().length > 0 && pr.headRefName.startsWith(prefix)
    )
  ) {
    return true;
  }
  const lowerTitle = pr.title.toLowerCase();
  return conventions.release.titlePrefixes.some(
    (prefix) =>
      prefix.trim().length > 0 && lowerTitle.startsWith(prefix.toLowerCase())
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

interface ReleasePolicyRule {
  readonly allowPath: (filePath: string) => boolean;
  readonly nonReleaseReason: string;
  readonly okReason: string;
}

const CHANGESETS_RELEASE_RULE: ReleasePolicyRule = {
  allowPath: isChangesetsAllowedPath,
  nonReleaseReason:
    "Changesets release PR touched paths outside package.json, CHANGELOG.md, and .changeset/*.",
  okReason: "Changesets release PR touches only release files with green CI.",
};

function buildConfiguredReleaseRule(
  conventions: ConventionsConfig
): ReleasePolicyRule {
  const allowedBasenames = new Set(conventions.release.allowedBasenames);
  const prefixes = conventions.release.allowedPathPrefixes;
  const { label } = conventions.release;
  return {
    allowPath: (filePath: string) =>
      hasAllowedBasename(filePath, allowedBasenames) ||
      prefixes.some((prefix) => filePath.startsWith(prefix)),
    nonReleaseReason: `${label} release PR touched paths outside configured release manifests and notes.`,
    okReason: `${label} release PR touches only release files with green CI.`,
  };
}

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
  options?: {
    readonly conventions?: ConventionsConfig;
    readonly trackedByNestorLedger?: boolean;
  }
): boolean {
  const conventions = options?.conventions ?? DEFAULT_CONVENTIONS_CONFIG;
  return (
    checkReadyPreconditions(pr) === null &&
    pr.files.length === pr.changedFiles &&
    !isExternalContributorPr(pr, conventions) &&
    !isRenovateSecurityPr(pr) &&
    !isConfiguredReleasePr(pr, conventions) &&
    !isChangesetsReleasePr(pr, conventions) &&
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
    (pr.files.length === pr.changedFiles
      ? null
      : "Pull request file list is incomplete.") ??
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

function shouldRequireDocsBuildCheck(
  pr: GitHubPullRequestSummary,
  options: PolicyEvaluationOptions,
  conventions: ConventionsConfig
): boolean {
  if (conventions.docs.tool === "none") {
    return false;
  }
  if (options.requiresVaporPressBuildCheck === true) {
    return true;
  }
  if (pr.files.some((filePath) => isDocsSitePath(filePath, conventions.docs))) {
    return true;
  }
  const docsToolLabel = conventions.docs.tool.toLowerCase();
  return pr.labels.some((label) => label.toLowerCase() === docsToolLabel);
}

function isDocumentationPr(
  pr: GitHubPullRequestSummary,
  conventions: ConventionsConfig
): boolean {
  if (isDocsOnlyPr(pr.files, conventions.docs)) {
    return true;
  }
  const docsToolLabel = conventions.docs.tool.toLowerCase();
  return pr.labels.some((label) => {
    const lower = label.toLowerCase();
    return lower === "docs" || lower === docsToolLabel;
  });
}

export function evaluatePullRequestPolicy(
  pr: GitHubPullRequestSummary,
  options: PolicyEvaluationOptions
): DeterministicPrPolicyOutcome {
  const conventions = options.conventions ?? DEFAULT_CONVENTIONS_CONFIG;

  if (isConfiguredReleasePr(pr, conventions)) {
    return evaluateReleasePrPolicy(pr, buildConfiguredReleaseRule(conventions));
  }

  if (isChangesetsReleasePr(pr, conventions)) {
    return evaluateReleasePrPolicy(pr, CHANGESETS_RELEASE_RULE);
  }

  if (isExternalContributorPr(pr, conventions)) {
    const reason =
      !pr.isCrossRepository &&
      pr.authorLogin !== null &&
      isBotActor(pr.authorLogin, pr.authorIsBot)
        ? `Same-repository bot PR by @${pr.authorLogin} is not trusted in runtime_config['conventions'] (add "${pr.authorLogin}" to release.botLogins for release auto-merge or internalAccounts via nestor_config_set).`
        : "External contributor PR never executes locally and requires human review in digest.";
    return {
      enqueueClassifier: false,
      enqueueLocalJob: false,
      kind: "pr",
      outcome: "external_needs_review",
      prClass: "external",
      reason,
    };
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

  const isDocsPr = isDocumentationPr(pr, conventions);
  if (
    isDocsPr &&
    shouldRequireDocsBuildCheck(pr, options, conventions) &&
    !hasPassingDocsBuildCheck(pr, conventions.docs)
  ) {
    return {
      enqueueClassifier: false,
      enqueueLocalJob: false,
      kind: "pr",
      outcome: "needs_review",
      prClass: "agent",
      reason: `Docs PR requires a passing ${conventions.docs.label} site build check before auto-merge.`,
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
      ? `Cross-model reviewed docs PR passed ${conventions.docs.label} build check and preconditions.`
      : "Cross-model reviewed agent PR passed deterministic preconditions.",
  };
}
