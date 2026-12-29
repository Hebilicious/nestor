import { Option, Schema } from "effect";

import { isBotActor, isRenovateAuthor } from "./automerge-policy.ts";
import type { IssueTriageClassification } from "./classifier.ts";
import type { IssueExecutionProfile, IssueTrustContext } from "./contracts.ts";
import { IssueTrustContextSchema } from "./contracts.ts";
import { DEFAULT_CONVENTIONS_CONFIG, hasMatchingLogin } from "./conventions.ts";
import type { ConventionsConfig } from "./conventions.ts";
import type { GitHubIssueSummary } from "./github.ts";

export type IssueAuthorPolicyOutcome =
  | {
      readonly kind: "ignore_bot_dashboard";
      readonly reason: string;
    }
  | {
      readonly authorTrust: "owner";
      readonly executionProfile: "unrestricted";
      readonly gateStatus: "trusted_owner";
      readonly kind: "enqueue_owner";
      readonly ownerApproved: true;
    }
  | {
      readonly authorTrust: "external";
      readonly executionProfile: "restricted_untrusted";
      readonly gateStatus: "awaiting_owner_approval";
      readonly kind: "gate_external";
      readonly ownerApproved: false;
      readonly reason: string;
    };

const LegacyExternalIssueSchema = Schema.Struct({
  externalAuthor: Schema.NullOr(Schema.String),
});

// BOUNDARY: Decode persisted agent_ledger.classifier_json into typed IssueTrustContext.
const decodeIssueTrustContext = Schema.decodeUnknownOption(
  IssueTrustContextSchema
);
// BOUNDARY: Decode legacy pre-gate external issue JSON payloads conservatively as unapproved.
const decodeLegacyExternalIssue = Schema.decodeUnknownOption(
  LegacyExternalIssueSchema
);

export function isRenovateDependencyDashboard(
  issue: Pick<GitHubIssueSummary, "authorLogin" | "title">
): boolean {
  return (
    isRenovateAuthor(issue.authorLogin) &&
    issue.title.trim().toLowerCase() === "dependency dashboard"
  );
}

/**
 * Verify both GitHub authorAssociation (`OWNER`) and owner login match (plus configured trusted issue bots).
 * All other associations (`COLLABORATOR`, `MEMBER`, `CONTRIBUTOR`, `NONE`, or `null`) fail closed as external.
 */
export function isTrustedOwnerIssueAuthor(
  repo: string,
  authorLogin: string | null,
  authorAssociation: string,
  conventions: ConventionsConfig = DEFAULT_CONVENTIONS_CONFIG
): boolean {
  if (authorLogin === null) {
    return false;
  }
  if (hasMatchingLogin(authorLogin, conventions.trustedIssueBots)) {
    return true;
  }
  const [repoOwner] = repo.split("/");
  return (
    authorAssociation === "OWNER" &&
    repoOwner !== undefined &&
    authorLogin.toLowerCase() === repoOwner.toLowerCase()
  );
}

/** Classify whether a GitHub issue is ignored (Renovate dashboard), trusted owner work, or untrusted external text. */
export function evaluateIssueAuthorPolicy(
  repo: string,
  issue: GitHubIssueSummary,
  conventions: ConventionsConfig = DEFAULT_CONVENTIONS_CONFIG
): IssueAuthorPolicyOutcome {
  if (isRenovateDependencyDashboard(issue)) {
    return {
      kind: "ignore_bot_dashboard",
      reason:
        "Renovate Dependency Dashboard is tracked via PRs, not dispatched as an issue job.",
    };
  }
  if (
    isTrustedOwnerIssueAuthor(
      repo,
      issue.authorLogin,
      issue.authorAssociation,
      conventions
    )
  ) {
    return {
      authorTrust: "owner",
      executionProfile: "unrestricted",
      gateStatus: "trusted_owner",
      kind: "enqueue_owner",
      ownerApproved: true,
    };
  }
  const reason =
    issue.authorLogin !== null &&
    isBotActor(issue.authorLogin, issue.authorIsBot)
      ? `Untrusted bot issue by @${issue.authorLogin} requires owner approval, or add "${issue.authorLogin}" to runtime_config['conventions'].trustedIssueBots via nestor_config_set.`
      : "External-author issue requires human triage confirmation or restricted profile approval before laptop dispatch.";
  return {
    authorTrust: "external",
    executionProfile: "restricted_untrusted",
    gateStatus: "awaiting_owner_approval",
    kind: "gate_external",
    ownerApproved: false,
    reason,
  };
}

/** Parse persisted issue trust metadata from `agent_ledger.classifier_json`, failing closed on legacy external tags. */
export function parseIssueTrustMetadata(
  classifierJson: Schema.JsonObject | null
): IssueTrustContext | null {
  if (classifierJson === null) {
    return null;
  }
  const decoded = decodeIssueTrustContext(classifierJson);
  if (Option.isSome(decoded)) {
    return decoded.value;
  }
  const legacy = decodeLegacyExternalIssue(classifierJson);
  if (Option.isSome(legacy)) {
    return {
      authorAssociation: null,
      authorLogin: legacy.value.externalAuthor,
      authorTrust: "external",
      executionProfile: "restricted_untrusted",
      gateStatus: "awaiting_owner_approval",
      ownerApproved: false,
    };
  }
  return null;
}

export function buildOwnerIssueClassifierJson(
  issue: GitHubIssueSummary
): Schema.JsonObject {
  return {
    authorAssociation: issue.authorAssociation,
    authorLogin: issue.authorLogin,
    authorTrust: "owner",
    executionProfile: "unrestricted",
    gateStatus: "trusted_owner",
    ownerApproved: true,
  };
}

export function buildExternalIssueClassifierJson(params: {
  readonly issue: GitHubIssueSummary;
  readonly reason?: string;
  readonly triage: IssueTriageClassification | null;
  readonly triageError: string | null;
}): Schema.JsonObject {
  const baseEntries: [string, Schema.Json][] = [
    ["authorAssociation", params.issue.authorAssociation],
    ["authorLogin", params.issue.authorLogin],
    ["authorTrust", "external"],
    ["executionProfile", "restricted_untrusted"],
    ["externalAuthor", params.issue.authorLogin],
    ["gateStatus", "awaiting_owner_approval"],
    ["ownerApproved", false],
    ["reason", params.reason ?? "External issue requires human confirmation"],
  ];
  if (params.triage !== null) {
    baseEntries.push([
      "triage",
      {
        actionable: params.triage.actionable,
        confidence: params.triage.confidence,
        kind: params.triage.kind,
        modelUsed: params.triage.modelUsed,
        needsHumanConfirmation: params.triage.needsHumanConfirmation,
        priority: params.triage.priority,
        provider: params.triage.provider,
      },
    ]);
  }
  if (params.triageError !== null) {
    baseEntries.push(["triageError", params.triageError]);
  }
  return Object.fromEntries(baseEntries);
}

export function buildApprovedIssueClassifierJson(params: {
  readonly approvedAt: string;
  readonly existingJson: Schema.JsonObject | null;
  readonly executionProfile: IssueExecutionProfile;
  readonly note: string | undefined;
  readonly trust: IssueTrustContext;
}): Schema.JsonObject {
  const baseEntries: [string, Schema.Json][] =
    params.existingJson === null ? [] : Object.entries(params.existingJson);
  const filtered = baseEntries.filter(
    ([key]) =>
      key !== "approvedAt" &&
      key !== "approvalNote" &&
      key !== "executionProfile" &&
      key !== "gateStatus" &&
      key !== "ownerApproved" &&
      key !== "authorAssociation" &&
      key !== "authorLogin" &&
      key !== "authorTrust"
  );
  filtered.push(
    ["approvedAt", params.approvedAt],
    ["authorAssociation", params.trust.authorAssociation],
    ["authorLogin", params.trust.authorLogin],
    ["authorTrust", params.trust.authorTrust],
    ["executionProfile", params.executionProfile],
    ["gateStatus", "owner_approved"],
    ["ownerApproved", true]
  );
  if (params.note !== undefined && params.note.trim().length > 0) {
    filtered.push(["approvalNote", params.note.trim()]);
  }
  return Object.fromEntries(filtered);
}
