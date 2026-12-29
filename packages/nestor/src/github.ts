import {
  Clock,
  Context,
  Effect,
  Layer,
  Predicate,
  Ref,
  Result,
  Schema,
  Semaphore,
} from "effect";
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";

import { isRenovateAuthor, shouldFetchPrDiff } from "./automerge-policy.ts";
import type {
  NestorUpstreamError,
  NestorValidationError,
} from "./contracts.ts";
import {
  NestorUpstreamErrorSchema,
  NestorValidationErrorSchema,
} from "./contracts.ts";
import { DEFAULT_CONVENTIONS_CONFIG } from "./conventions.ts";
import type { ConventionsConfig } from "./conventions.ts";
import { GitHubAppJwtSigner, mintGitHubAppJwt } from "./github-auth.ts";
import { PullRequestComparison, completeDiff } from "./pr-diff.ts";
import type { PrDiff } from "./pr-diff.ts";
import { WorkspaceFileFetcher } from "./workspace-discovery.ts";
import type { DiscoveredManifestFile } from "./workspace-discovery.ts";

export {
  GitHubAppJwtSigner,
  encodeBase64Url,
  mintGitHubAppJwt,
  pemToPkcs8Der,
} from "./github-auth.ts";
export type { MintJwtOptions } from "./github-auth.ts";

const DEFAULT_API_BASE_URL = "https://api.github.com";
const GRAPHQL_BATCH_SIZE = 5;
const MAX_WORKSPACE_MANIFESTS = 40;
const TOKEN_REFRESH_BUFFER_MS = 60_000;

const IGNORED_MANIFEST_SEGMENTS = new Set([
  "node_modules",
  ".git",
  "dist",
  "target",
  ".tmp",
  ".worktrees",
  "fixtures",
  "__fixtures__",
  "test",
  "tests",
]);

const WORKSPACE_MANIFEST_BASENAMES = new Set([
  "package.json",
  "Cargo.toml",
  "pyproject.toml",
  "jsr.json",
  "pnpm-workspace.yaml",
]);

export interface GitHubAppConfig {
  readonly apiBaseUrl?: string;
  readonly appId: string;
  readonly installationId: string;
  readonly privateKeyPem: string;
}

export interface GitHubIssueSummary {
  readonly authorAssociation: string;
  readonly authorIsBot?: boolean;
  readonly authorLogin: string | null;
  readonly body: string;
  readonly createdAt: string;
  readonly labels: readonly string[];
  readonly number: number;
  readonly title: string;
  readonly updatedAt: string;
}

export type GitHubChecksState =
  | "EXPECTED"
  | "ERROR"
  | "FAILURE"
  | "PENDING"
  | "SUCCESS";

export interface GitHubCheckContextSummary {
  readonly conclusion: string | null;
  readonly name: string;
  readonly state: string | null;
}

export interface GitHubMergedPullRequestSummary {
  readonly body: string;
  readonly files: readonly string[];
  readonly mergeCommitOid: string;
  readonly mergedAt: string;
  readonly number: number;
  readonly title: string;
}

export interface GitHubPullRequestSummary {
  readonly diff?: PrDiff;
  readonly additions: number;
  readonly authorAssociation: string;
  readonly authorIsBot?: boolean;
  readonly authorLogin: string | null;
  readonly autoMergeEnabled: boolean;
  readonly baseRefName: string;
  readonly body: string;
  readonly changedFiles: number;
  readonly checkContexts: readonly GitHubCheckContextSummary[];
  readonly checksState: GitHubChecksState | null;
  readonly createdAt: string;
  readonly deletions: number;
  readonly files: readonly string[];
  readonly hasUnresolvedReviewThreads: boolean;
  readonly headRefName: string;
  readonly headRefOid: string;
  readonly id: string;
  readonly isCrossRepository: boolean;
  readonly isDraft: boolean;
  readonly labels: readonly string[];
  readonly mergeStateStatus: string;
  readonly mergeable: string;
  readonly number: number;
  readonly title: string;
  readonly updatedAt: string;
}

export interface GitHubRepoFilesSummary {
  readonly agentsMdText: string | null;
  readonly nestorSkillText: string | null;
  readonly cargoTomlText: string | null;
  readonly ciWorkflowText: string | null;
  readonly hasSkillsDir: boolean;
  readonly jsrJsonText: string | null;
  readonly kazixConfigText: string | null;
  readonly kazixPklText: string | null;
  readonly moonWorkspaceText: string | null;
  readonly oxfmtConfigText: string | null;
  readonly oxlintConfigText: string | null;
  readonly packageJsonText: string | null;
  readonly pnpmWorkspaceText: string | null;
  readonly pyprojectText: string | null;
  readonly readmeText: string | null;
  readonly releaseWorkflowText: string | null;
  readonly renovateConfigText: string | null;
  readonly skillNames: readonly string[];
}

export interface GitHubRepoSnapshot {
  readonly defaultBranch: string;
  readonly files: GitHubRepoFilesSummary;
  readonly isArchived: boolean;
  readonly issues: readonly GitHubIssueSummary[];
  readonly latestRelease: string | null;
  readonly mergedPullRequests: readonly GitHubMergedPullRequestSummary[];
  readonly openIssuesCount: number;
  readonly openPrsCount: number;
  readonly pullRequests: readonly GitHubPullRequestSummary[];
  readonly repo: string;
  readonly stars: number;
}

export interface AddIssueCommentInput {
  readonly body: string;
  readonly issueNumber: number;
  readonly repo: string;
}

export interface AddIssueCommentOutput {
  readonly id: number;
  readonly url: string;
}

export interface AddLabelsInput {
  readonly issueNumber: number;
  readonly labels: readonly string[];
  readonly repo: string;
}

export interface EnableAutoMergeInput {
  readonly expectedHeadOid: string;
  readonly pullRequestId: string;
}

export interface EnableAutoMergeOutput {
  readonly enabledAt: string | null;
  readonly mergeMethod: string;
  readonly number: number;
  readonly pullRequestId: string;
}

export interface GitHubReleasesMetrics {
  readonly releaseCount: number;
  readonly totalAssetDownloads: number;
}

export interface GitHubTrafficDay {
  readonly count: number;
  readonly date: string;
  readonly uniques: number;
}

export interface GitHubTrafficPartialError {
  readonly endpoint: "clones" | "views";
  readonly message: string;
}

export interface GitHubTrafficSummary {
  readonly clones: readonly GitHubTrafficDay[];
  readonly partialErrors?: readonly GitHubTrafficPartialError[];
  readonly views: readonly GitHubTrafficDay[];
}

interface CachedInstallationToken {
  readonly expiresAtMs: number;
  readonly token: string;
}

interface OwnerRepoSlug {
  readonly fullName: string;
  readonly name: string;
  readonly owner: string;
}

const VALID_GITHUB_SEGMENT = /^[A-Za-z0-9_.-]+$/u;

interface BatchGraphQlQuery {
  readonly aliases: readonly string[];
  readonly query: string;
  readonly variables: Record<string, string>;
}

const InstallationTokenResponseSchema = Schema.Struct({
  expires_at: Schema.String,
  token: Schema.String,
});

const CommentResponseSchema = Schema.Struct({
  html_url: Schema.String,
  id: Schema.Int,
});

const LabelsResponseSchema = Schema.Array(
  Schema.Struct({
    name: Schema.String,
  })
);

const ChecksStateSchema = Schema.Literals([
  "EXPECTED",
  "ERROR",
  "FAILURE",
  "PENDING",
  "SUCCESS",
]);

const GraphQlErrorEntrySchema = Schema.Struct({
  message: Schema.String,
  path: Schema.optionalKey(
    Schema.Array(Schema.Union([Schema.String, Schema.Int]))
  ),
  type: Schema.optionalKey(Schema.String),
});

function partitionBatchGraphQlErrors(
  errors: readonly (typeof GraphQlErrorEntrySchema.Type)[],
  aliases: readonly string[]
) {
  const aliasSet = new Set(aliases);
  const erroredAliases = new Set<string>();
  const unattributedMessages: string[] = [];
  const allMessages: string[] = [];
  for (const entry of errors) {
    allMessages.push(entry.message);
    const root = entry.path?.[0];
    if (Predicate.isString(root) && aliasSet.has(root)) {
      erroredAliases.add(root);
    } else {
      unattributedMessages.push(entry.message);
    }
  }
  return { allMessages, erroredAliases, unattributedMessages };
}

const BlobObjectSchema = Schema.Struct({
  text: Schema.optionalKey(Schema.NullOr(Schema.String)),
});

const TreeObjectSchema = Schema.Struct({
  entries: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        name: Schema.String,
      })
    )
  ),
});

const RepoReleasesResponseSchema = Schema.Array(
  Schema.Struct({
    assets: Schema.optionalKey(
      Schema.Array(
        Schema.Struct({
          download_count: Schema.Int,
        })
      )
    ),
  })
);

const TrafficEntrySchema = Schema.Struct({
  count: Schema.Int,
  timestamp: Schema.String,
  uniques: Schema.Int,
});

const TrafficViewsResponseSchema = Schema.Struct({
  views: Schema.Array(TrafficEntrySchema),
});

const TrafficClonesResponseSchema = Schema.Struct({
  clones: Schema.Array(TrafficEntrySchema),
});

function normalizeTrafficDays(
  entries: readonly (typeof TrafficEntrySchema.Type)[]
): readonly GitHubTrafficDay[] {
  return entries
    .map((entry) => ({
      count: entry.count,
      date: entry.timestamp.slice(0, 10),
      uniques: entry.uniques,
    }))
    .toSorted((left, right) => left.date.localeCompare(right.date));
}

const LabelConnectionSchema = Schema.Struct({
  nodes: Schema.Array(
    Schema.Struct({
      name: Schema.String,
    })
  ),
});

const RawIssueSchema = Schema.Struct({
  author: Schema.NullOr(
    Schema.Struct({
      __typename: Schema.optionalKey(Schema.String),
      login: Schema.String,
    })
  ),
  authorAssociation: Schema.String,
  body: Schema.String,
  createdAt: Schema.String,
  labels: LabelConnectionSchema,
  number: Schema.Int,
  title: Schema.String,
  updatedAt: Schema.String,
});

const RawCheckContextNodeSchema = Schema.Struct({
  __typename: Schema.optionalKey(Schema.String),
  conclusion: Schema.optionalKey(Schema.NullOr(Schema.String)),
  context: Schema.optionalKey(Schema.String),
  name: Schema.optionalKey(Schema.String),
  state: Schema.optionalKey(Schema.NullOr(Schema.String)),
  status: Schema.optionalKey(Schema.NullOr(Schema.String)),
});

const RawMergedPullRequestSchema = Schema.Struct({
  body: Schema.String,
  files: Schema.NullOr(
    Schema.Struct({
      nodes: Schema.Array(
        Schema.Struct({
          path: Schema.String,
        })
      ),
    })
  ),
  mergeCommit: Schema.NullOr(
    Schema.Struct({
      oid: Schema.String,
    })
  ),
  mergedAt: Schema.NullOr(Schema.String),
  number: Schema.Int,
  title: Schema.String,
});

const RawPullRequestSchema = Schema.Struct({
  additions: Schema.Int,
  author: Schema.NullOr(
    Schema.Struct({
      login: Schema.String,
      __typename: Schema.optionalKey(Schema.String),
    })
  ),
  authorAssociation: Schema.String,
  autoMergeRequest: Schema.NullOr(
    Schema.Struct({
      mergeMethod: Schema.String,
    })
  ),
  baseRefName: Schema.String,
  baseRefOid: Schema.optionalKey(Schema.String),
  body: Schema.String,
  changedFiles: Schema.Int,
  commits: Schema.Struct({
    nodes: Schema.Array(
      Schema.Struct({
        commit: Schema.Struct({
          statusCheckRollup: Schema.NullOr(
            Schema.Struct({
              contexts: Schema.optionalKey(
                Schema.Struct({
                  nodes: Schema.Array(RawCheckContextNodeSchema),
                })
              ),
              state: ChecksStateSchema,
            })
          ),
        }),
      })
    ),
  }),
  createdAt: Schema.String,
  deletions: Schema.Int,
  files: Schema.NullOr(
    Schema.Struct({
      nodes: Schema.Array(
        Schema.Struct({
          path: Schema.String,
        })
      ),
    })
  ),
  headRefName: Schema.String,
  headRefOid: Schema.String,
  id: Schema.String,
  isCrossRepository: Schema.Boolean,
  isDraft: Schema.Boolean,
  labels: LabelConnectionSchema,
  mergeStateStatus: Schema.String,
  mergeable: Schema.String,
  number: Schema.Int,
  reviewThreads: Schema.Struct({
    pageInfo: Schema.optionalKey(
      Schema.Struct({ hasNextPage: Schema.Boolean })
    ),
    nodes: Schema.Array(
      Schema.Struct({
        isResolved: Schema.Boolean,
      })
    ),
  }),
  title: Schema.String,
  updatedAt: Schema.String,
});

const RawRepositorySchema = Schema.Struct({
  agentsMd: Schema.NullOr(BlobObjectSchema),
  nestorSkill: Schema.NullOr(BlobObjectSchema),
  cargoToml: Schema.NullOr(BlobObjectSchema),
  ciYaml: Schema.optionalKey(Schema.NullOr(BlobObjectSchema)),
  ciYml: Schema.optionalKey(Schema.NullOr(BlobObjectSchema)),
  defaultBranchRef: Schema.NullOr(Schema.Struct({ name: Schema.String })),
  isArchived: Schema.Boolean,
  issues: Schema.Struct({
    nodes: Schema.Array(RawIssueSchema),
    totalCount: Schema.Int,
  }),
  jsrJson: Schema.NullOr(BlobObjectSchema),
  kazixAppConfigJson: Schema.optionalKey(Schema.NullOr(BlobObjectSchema)),
  kazixJson: Schema.optionalKey(Schema.NullOr(BlobObjectSchema)),
  kazixPkl: Schema.optionalKey(Schema.NullOr(BlobObjectSchema)),
  latestRelease: Schema.NullOr(Schema.Struct({ tagName: Schema.String })),
  mergedPullRequests: Schema.optionalKey(
    Schema.Struct({
      nodes: Schema.Array(RawMergedPullRequestSchema),
    })
  ),
  moonYml: Schema.NullOr(BlobObjectSchema),
  nameWithOwner: Schema.String,
  oxfmtConfig: Schema.optionalKey(Schema.NullOr(BlobObjectSchema)),
  oxfmtrcJson: Schema.optionalKey(Schema.NullOr(BlobObjectSchema)),
  oxlintConfig: Schema.optionalKey(Schema.NullOr(BlobObjectSchema)),
  oxlintrcJson: Schema.optionalKey(Schema.NullOr(BlobObjectSchema)),
  packageJson: Schema.NullOr(BlobObjectSchema),
  pnpmWorkspace: Schema.NullOr(BlobObjectSchema),
  pullRequests: Schema.Struct({
    nodes: Schema.Array(RawPullRequestSchema),
    totalCount: Schema.Int,
  }),
  pyprojectToml: Schema.NullOr(BlobObjectSchema),
  readmeMd: Schema.NullOr(BlobObjectSchema),
  releasePleaseYml: Schema.optionalKey(Schema.NullOr(BlobObjectSchema)),
  releaseYaml: Schema.optionalKey(Schema.NullOr(BlobObjectSchema)),
  releaseYml: Schema.NullOr(BlobObjectSchema),
  renovateHiddenJson: Schema.NullOr(BlobObjectSchema),
  renovateJson: Schema.NullOr(BlobObjectSchema),
  renovateJson5: Schema.optionalKey(Schema.NullOr(BlobObjectSchema)),
  renovatercJson: Schema.optionalKey(Schema.NullOr(BlobObjectSchema)),
  skillsDir: Schema.NullOr(TreeObjectSchema),
  stargazerCount: Schema.Int,
});

const RawBatchResponseSchema = Schema.Struct({
  data: Schema.optionalKey(
    Schema.NullOr(Schema.Record(Schema.String, Schema.Unknown))
  ),
  errors: Schema.optionalKey(Schema.Array(GraphQlErrorEntrySchema)),
});

// BOUNDARY: Validate each surviving repository alias after isolating per-repo GraphQL errors.
const decodeRawRepository = Schema.decodeUnknownEffect(RawRepositorySchema);

const EnableAutoMergeResponseSchema = Schema.Struct({
  data: Schema.optionalKey(
    Schema.Struct({
      enablePullRequestAutoMerge: Schema.NullOr(
        Schema.Struct({
          pullRequest: Schema.Struct({
            autoMergeRequest: Schema.NullOr(
              Schema.Struct({
                enabledAt: Schema.NullOr(Schema.String),
                mergeMethod: Schema.String,
              })
            ),
            id: Schema.String,
            number: Schema.Int,
          }),
        })
      ),
    })
  ),
  errors: Schema.optionalKey(Schema.Array(GraphQlErrorEntrySchema)),
});

const MergePullRequestResponseSchema = Schema.Struct({
  data: Schema.optionalKey(
    Schema.Struct({
      mergePullRequest: Schema.NullOr(
        Schema.Struct({
          pullRequest: Schema.Struct({
            id: Schema.String,
            mergedAt: Schema.NullOr(Schema.String),
            number: Schema.Int,
          }),
        })
      ),
    })
  ),
  errors: Schema.optionalKey(Schema.Array(GraphQlErrorEntrySchema)),
});

const GitTreeEntrySchema = Schema.Struct({
  path: Schema.String,
  type: Schema.String,
});

const GitTreeResponseSchema = Schema.Struct({
  tree: Schema.Array(GitTreeEntrySchema),
  truncated: Schema.optionalKey(Schema.Boolean),
});

const RawManifestBlobsResponseSchema = Schema.Struct({
  data: Schema.optionalKey(
    Schema.Struct({
      repository: Schema.optionalKey(
        Schema.NullOr(
          Schema.Record(Schema.String, Schema.NullOr(BlobObjectSchema))
        )
      ),
    })
  ),
  errors: Schema.optionalKey(Schema.Array(GraphQlErrorEntrySchema)),
});

const REPO_SNAPSHOT_FRAGMENT = `
  fragment NestorRepoFields on Repository {
    nameWithOwner
    isArchived
    stargazerCount
    defaultBranchRef { name }
    latestRelease { tagName }
    issues(states: OPEN, first: 25, orderBy: { field: UPDATED_AT, direction: DESC }) {
      totalCount
      nodes {
        number
        title
        body
        createdAt
        updatedAt
        author { login __typename }
        authorAssociation
        labels(first: 15) { nodes { name } }
      }
    }
    pullRequests(states: OPEN, first: 25, orderBy: { field: UPDATED_AT, direction: DESC }) {
      totalCount
      nodes {
        id
        number
        title
        body
        headRefOid
        headRefName
        baseRefName baseRefOid
        isDraft
        isCrossRepository
        author { login __typename }
        authorAssociation
        mergeable
        mergeStateStatus
        autoMergeRequest { mergeMethod }
        additions
        deletions
        changedFiles
        files(first: 40) { nodes { path } }
        labels(first: 15) { nodes { name } }
        reviewThreads(first: 30) { pageInfo { hasNextPage } nodes { isResolved } }
        commits(last: 1) {
          nodes {
            commit {
              statusCheckRollup {
                state
                contexts(first: 50) {
                  nodes {
                    __typename
                    ... on CheckRun { name conclusion status }
                    ... on StatusContext { context state }
                  }
                }
              }
            }
          }
        }
        createdAt
        updatedAt
      }
    }
    mergedPullRequests: pullRequests(states: MERGED, first: 10, orderBy: { field: UPDATED_AT, direction: DESC }) {
      nodes {
        number
        title
        body
        mergedAt
        mergeCommit { oid }
        files(first: 50) { nodes { path } }
      }
    }
    packageJson: object(expression: "HEAD:package.json") { ... on Blob { text } }
    pnpmWorkspace: object(expression: "HEAD:pnpm-workspace.yaml") { ... on Blob { text } }
    cargoToml: object(expression: "HEAD:Cargo.toml") { ... on Blob { text } }
    pyprojectToml: object(expression: "HEAD:pyproject.toml") { ... on Blob { text } }
    jsrJson: object(expression: "HEAD:jsr.json") { ... on Blob { text } }
    kazixAppConfigJson: object(expression: "HEAD:.kazix/config.json") { ... on Blob { text } }
    kazixJson: object(expression: "HEAD:kazix.json") { ... on Blob { text } }
    kazixPkl: object(expression: "HEAD:kazix.pkl") { ... on Blob { text } }
    moonYml: object(expression: "HEAD:.moon/workspace.yml") { ... on Blob { text } }
    oxlintConfig: object(expression: "HEAD:oxlint.config.ts") { ... on Blob { text } }
    oxlintrcJson: object(expression: "HEAD:.oxlintrc.json") { ... on Blob { text } }
    oxfmtConfig: object(expression: "HEAD:oxfmt.config.ts") { ... on Blob { text } }
    oxfmtrcJson: object(expression: "HEAD:.oxfmtrc.json") { ... on Blob { text } }
    renovateJson: object(expression: "HEAD:renovate.json") { ... on Blob { text } }
    renovateHiddenJson: object(expression: "HEAD:.github/renovate.json") { ... on Blob { text } }
    renovateJson5: object(expression: "HEAD:renovate.json5") { ... on Blob { text } }
    renovatercJson: object(expression: "HEAD:.renovaterc.json") { ... on Blob { text } }
    releaseYml: object(expression: "HEAD:.github/workflows/release.yml") { ... on Blob { text } }
    releaseYaml: object(expression: "HEAD:.github/workflows/release.yaml") { ... on Blob { text } }
    releasePleaseYml: object(expression: "HEAD:.github/workflows/release-please.yml") { ... on Blob { text } }
    ciYml: object(expression: "HEAD:.github/workflows/ci.yml") { ... on Blob { text } }
    ciYaml: object(expression: "HEAD:.github/workflows/ci.yaml") { ... on Blob { text } }
    readmeMd: object(expression: "HEAD:README.md") { ... on Blob { text } }
    nestorSkill: object(expression: "HEAD:.agents/skills/nestor/SKILL.md") { ... on Blob { text } }
    agentsMd: object(expression: "HEAD:AGENTS.md") { ... on Blob { text } }
    skillsDir: object(expression: "HEAD:.agents/skills") { ... on Tree { entries { name } } }
  }
`;

const ENABLE_AUTO_MERGE_MUTATION = `
  mutation NestorEnableAutoMerge(
    $pullRequestId: ID!
    $expectedHeadOid: GitObjectID!
    $mergeMethod: PullRequestMergeMethod!
  ) {
    enablePullRequestAutoMerge(
      input: {
        expectedHeadOid: $expectedHeadOid
        mergeMethod: $mergeMethod
        pullRequestId: $pullRequestId
      }
    ) {
      pullRequest {
        id
        number
        autoMergeRequest {
          enabledAt
          mergeMethod
        }
      }
    }
  }
`;

const MERGE_PULL_REQUEST_MUTATION = `
  mutation NestorMergePullRequest(
    $pullRequestId: ID!
    $expectedHeadOid: GitObjectID!
    $mergeMethod: PullRequestMergeMethod!
  ) {
    mergePullRequest(
      input: {
        expectedHeadOid: $expectedHeadOid
        mergeMethod: $mergeMethod
        pullRequestId: $pullRequestId
      }
    ) {
      pullRequest {
        id
        number
        mergedAt
      }
    }
  }
`;

function upstreamError(status: number, message: string): NestorUpstreamError {
  return NestorUpstreamErrorSchema.make({
    message,
    service: "github",
    status,
  });
}

function isValidSlugSegment(segment: string): boolean {
  return (
    segment.length > 0 &&
    segment !== "." &&
    segment !== ".." &&
    VALID_GITHUB_SEGMENT.test(segment)
  );
}

function splitOwnerRepo(
  repo: string
): Effect.Effect<OwnerRepoSlug, NestorValidationError> {
  const parts = repo.split("/");
  const [owner, name] = parts;
  if (
    parts.length !== 2 ||
    owner === undefined ||
    name === undefined ||
    !isValidSlugSegment(owner) ||
    !isValidSlugSegment(name)
  ) {
    return Effect.fail(
      NestorValidationErrorSchema.make({
        message: `Expected valid GitHub repository in "owner/name" format, got "${repo}".`,
      })
    );
  }
  return Effect.succeed({ fullName: repo, name, owner });
}

function buildBatchQuery(repos: readonly OwnerRepoSlug[]): BatchGraphQlQuery {
  const variableDecls: string[] = [];
  const fields: string[] = [];
  const aliases: string[] = [];
  const variables: Record<string, string> = {};

  for (const [index, entry] of repos.entries()) {
    const alias = `r${index}`;
    const ownerVar = `owner${index}`;
    const nameVar = `name${index}`;
    aliases.push(alias);
    variableDecls.push(`$${ownerVar}: String!`, `$${nameVar}: String!`);
    fields.push(
      `${alias}: repository(owner: $${ownerVar}, name: $${nameVar}) { ...NestorRepoFields }`
    );
    variables[ownerVar] = entry.owner;
    variables[nameVar] = entry.name;
  }

  return {
    aliases,
    query: `query NestorRepoBatch(${variableDecls.join(", ")}) {\n  ${fields.join("\n  ")}\n}\n${REPO_SNAPSHOT_FRAGMENT}`,
    variables,
  };
}

function blobText(blob: typeof BlobObjectSchema.Type | null): string | null {
  return blob?.text ?? null;
}

function nonEmptyBlobText(
  blob: typeof BlobObjectSchema.Type | null
): string | null {
  const text = blobText(blob);
  return text !== null && text.trim().length > 0 ? text : null;
}

function pickPreferredRenovateConfig(
  candidates: readonly (string | null)[],
  renovatePreset: string | null = DEFAULT_CONVENTIONS_CONFIG.renovatePreset
): string | null {
  const present = candidates.filter((text): text is string => text !== null);
  if (renovatePreset !== null) {
    const matching = present.find((text) => text.includes(renovatePreset));
    if (matching !== undefined) {
      return matching;
    }
  }
  return present[0] ?? null;
}

function firstBlobText(
  candidates: readonly (typeof BlobObjectSchema.Type | null | undefined)[]
): string | null {
  for (const blob of candidates) {
    const text = blobText(blob ?? null);
    if (text !== null) {
      return text;
    }
  }
  return null;
}

function extractFilesSummary(
  raw: typeof RawRepositorySchema.Type,
  renovatePreset: string | null = DEFAULT_CONVENTIONS_CONFIG.renovatePreset
): GitHubRepoFilesSummary {
  const renovateConfigText = pickPreferredRenovateConfig(
    [
      blobText(raw.renovateJson),
      blobText(raw.renovateHiddenJson),
      blobText(raw.renovateJson5 ?? null),
      blobText(raw.renovatercJson ?? null),
    ],
    renovatePreset
  );
  const skillsEntries = raw.skillsDir?.entries;
  return {
    agentsMdText: blobText(raw.agentsMd),
    nestorSkillText: blobText(raw.nestorSkill),
    cargoTomlText: blobText(raw.cargoToml),
    ciWorkflowText: firstBlobText([raw.ciYml, raw.ciYaml]),
    hasSkillsDir: skillsEntries !== undefined && skillsEntries.length > 0,
    jsrJsonText: blobText(raw.jsrJson),
    kazixConfigText:
      nonEmptyBlobText(raw.kazixAppConfigJson ?? null) ??
      nonEmptyBlobText(raw.kazixJson ?? null),
    kazixPklText: nonEmptyBlobText(raw.kazixPkl ?? null),
    moonWorkspaceText: blobText(raw.moonYml),
    oxfmtConfigText: firstBlobText([raw.oxfmtConfig, raw.oxfmtrcJson]),
    oxlintConfigText: firstBlobText([raw.oxlintConfig, raw.oxlintrcJson]),
    packageJsonText: blobText(raw.packageJson),
    pnpmWorkspaceText: blobText(raw.pnpmWorkspace),
    pyprojectText: blobText(raw.pyprojectToml),
    readmeText: blobText(raw.readmeMd),
    releaseWorkflowText: firstBlobText([
      raw.releaseYml,
      raw.releaseYaml,
      raw.releasePleaseYml,
    ]),
    renovateConfigText,
    skillNames: (skillsEntries ?? [])
      .map((entry) => entry.name)
      .toSorted((left, right) => left.localeCompare(right)),
  };
}

function mapRawIssue(issue: typeof RawIssueSchema.Type): GitHubIssueSummary {
  return {
    authorAssociation: issue.authorAssociation,
    authorIsBot: issue.author?.__typename === "Bot",
    authorLogin: issue.author?.login ?? null,
    body: issue.body,
    createdAt: issue.createdAt,
    labels: issue.labels.nodes.map((label) => label.name),
    number: issue.number,
    title: issue.title,
    updatedAt: issue.updatedAt,
  };
}

function mapCheckContexts(
  nodes: readonly (typeof RawCheckContextNodeSchema.Type)[]
): readonly GitHubCheckContextSummary[] {
  const mapped: GitHubCheckContextSummary[] = [];
  for (const node of nodes) {
    const name = node.name ?? node.context ?? "";
    if (name.length === 0) {
      continue;
    }
    mapped.push({
      conclusion: node.conclusion ?? null,
      name,
      state: node.state ?? node.status ?? null,
    });
  }
  return mapped;
}

function mapMergedPullRequests(
  nodes: readonly (typeof RawMergedPullRequestSchema.Type)[]
): readonly GitHubMergedPullRequestSummary[] {
  const merged: GitHubMergedPullRequestSummary[] = [];
  for (const pr of nodes) {
    if (pr.mergedAt === null || pr.mergeCommit === null) {
      continue;
    }
    merged.push({
      body: pr.body,
      files: pr.files?.nodes.map((file) => file.path) ?? [],
      mergeCommitOid: pr.mergeCommit.oid,
      mergedAt: pr.mergedAt,
      number: pr.number,
      title: pr.title,
    });
  }
  return merged;
}

function mapRawPullRequest(
  pr: typeof RawPullRequestSchema.Type
): GitHubPullRequestSummary {
  const rollup = pr.commits.nodes[0]?.commit.statusCheckRollup ?? null;
  const checksState = rollup?.state ?? null;
  return {
    additions: pr.additions,
    authorAssociation: pr.authorAssociation,
    authorIsBot: pr.author?.__typename === "Bot",
    authorLogin: pr.author?.login ?? null,
    autoMergeEnabled: pr.autoMergeRequest !== null,
    baseRefName: pr.baseRefName,
    body: pr.body,
    changedFiles: pr.changedFiles,
    checkContexts: mapCheckContexts(rollup?.contexts?.nodes ?? []),
    checksState,
    createdAt: pr.createdAt,
    deletions: pr.deletions,
    files: pr.files?.nodes.map((file) => file.path) ?? [],
    hasUnresolvedReviewThreads: pr.reviewThreads.nodes.some(
      (thread) => !thread.isResolved
    ),
    headRefName: pr.headRefName,
    headRefOid: pr.headRefOid,
    id: pr.id,
    isCrossRepository: pr.isCrossRepository,
    isDraft: pr.isDraft,
    labels: pr.labels.nodes.map((label) => label.name),
    mergeStateStatus: pr.mergeStateStatus,
    mergeable: pr.mergeable,
    number: pr.number,
    title: pr.title,
    updatedAt: pr.updatedAt,
  };
}

function mapRawRepository(
  raw: typeof RawRepositorySchema.Type,
  renovatePreset: string | null = DEFAULT_CONVENTIONS_CONFIG.renovatePreset
): GitHubRepoSnapshot {
  return {
    defaultBranch: raw.defaultBranchRef?.name ?? "main",
    files: extractFilesSummary(raw, renovatePreset),
    isArchived: raw.isArchived,
    issues: raw.issues.nodes.map(mapRawIssue),
    latestRelease: raw.latestRelease?.tagName ?? null,
    mergedPullRequests: mapMergedPullRequests(
      raw.mergedPullRequests?.nodes ?? []
    ),
    openIssuesCount: raw.issues.totalCount,
    openPrsCount: raw.pullRequests.totalCount,
    pullRequests: raw.pullRequests.nodes.map(mapRawPullRequest),
    repo: raw.nameWithOwner,
    stars: raw.stargazerCount,
  };
}

function makePostRequest(
  url: string,
  token: string,
  body: Record<string, Schema.Json>
): Effect.Effect<HttpClientRequest.HttpClientRequest, NestorUpstreamError> {
  return HttpClientRequest.post(url).pipe(
    HttpClientRequest.bearerToken(token),
    HttpClientRequest.setHeader("Accept", "application/vnd.github+json"),
    HttpClientRequest.setHeader("User-Agent", "nestor-control-plane"),
    HttpClientRequest.bodyJson(body),
    Effect.mapError((cause) =>
      upstreamError(400, `Failed to encode GitHub JSON body: ${cause.message}`)
    )
  );
}

function makeGetRequest(
  url: string,
  token: string
): HttpClientRequest.HttpClientRequest {
  return HttpClientRequest.get(url).pipe(
    HttpClientRequest.bearerToken(token),
    HttpClientRequest.setHeader("Accept", "application/vnd.github+json"),
    HttpClientRequest.setHeader("User-Agent", "nestor-control-plane")
  );
}

interface AuthorizedGitHubRequester {
  readonly baseUrl: string;
  readonly getInstallationToken: Effect.Effect<string, NestorUpstreamError>;
  readonly sendAuthorizedJson: <A, I>(
    buildRequest: (
      token: string
    ) => Effect.Effect<
      HttpClientRequest.HttpClientRequest,
      NestorUpstreamError
    >,
    schema: Schema.Codec<A, I>
  ) => Effect.Effect<A, NestorUpstreamError>;
  readonly sendAuthorizedOptionalJson: <A, I>(
    buildRequest: (
      token: string
    ) => Effect.Effect<
      HttpClientRequest.HttpClientRequest,
      NestorUpstreamError
    >,
    schema: Schema.Codec<A, I>,
    emptyStatuses: ReadonlySet<number>
  ) => Effect.Effect<A | null, NestorUpstreamError>;
}

function createAuthorizedGitHubRequester(
  config: GitHubAppConfig
): Effect.Effect<
  AuthorizedGitHubRequester,
  never,
  HttpClient.HttpClient | GitHubAppJwtSigner
> {
  const baseUrl = (config.apiBaseUrl ?? DEFAULT_API_BASE_URL).replace(
    /\/+$/u,
    ""
  );
  return Effect.gen(function* () {
    const http = yield* HttpClient.HttpClient;
    const jwtSigner = yield* GitHubAppJwtSigner;
    const tokenRef = yield* Ref.make<CachedInstallationToken | null>(null);
    const tokenSemaphore = yield* Semaphore.make(1);

    function executeOptionalJsonRequest<A, I>(
      request: HttpClientRequest.HttpClientRequest,
      schema: Schema.Codec<A, I>,
      emptyStatuses: ReadonlySet<number>
    ): Effect.Effect<A | null, NestorUpstreamError> {
      return http.execute(request).pipe(
        Effect.mapError((cause) =>
          upstreamError(
            502,
            `GitHub request transport failed: ${cause.message}`
          )
        ),
        Effect.flatMap((response) => {
          if (emptyStatuses.has(response.status)) {
            return Effect.succeed(null);
          }
          if (response.status < 200 || response.status >= 300) {
            return response.text.pipe(
              Effect.orElseSucceed(() => ""),
              Effect.flatMap((bodyText) =>
                Effect.fail(
                  upstreamError(
                    response.status,
                    `GitHub returned HTTP ${response.status}: ${bodyText}`
                  )
                )
              )
            );
          }
          // BOUNDARY: Decode GitHub HTTP JSON response with Effect Schema.
          return HttpClientResponse.schemaBodyJson(schema)(response).pipe(
            Effect.mapError((cause) =>
              upstreamError(
                502,
                `GitHub returned unexpected response payload: ${cause.message}`
              )
            )
          );
        })
      );
    }

    const NO_EMPTY_STATUSES = new Set<number>();

    const getInstallationToken: Effect.Effect<string, NestorUpstreamError> =
      tokenSemaphore.withPermits(1)(
        Effect.gen(function* () {
          const nowMs = yield* Clock.currentTimeMillis;
          const cached = yield* Ref.get(tokenRef);
          if (
            cached !== null &&
            cached.expiresAtMs - nowMs > TOKEN_REFRESH_BUFFER_MS
          ) {
            return cached.token;
          }
          const appJwt = yield* mintGitHubAppJwt({
            appId: config.appId,
            nowMillis: nowMs,
            privateKeyPem: config.privateKeyPem,
          }).pipe(
            Effect.provideService(GitHubAppJwtSigner, jwtSigner),
            Effect.mapError((cause) =>
              upstreamError(
                500,
                `Failed to sign GitHub App JWT: ${cause.message}`
              )
            )
          );
          const request = HttpClientRequest.post(
            `${baseUrl}/app/installations/${config.installationId}/access_tokens`
          ).pipe(
            HttpClientRequest.bearerToken(appJwt),
            HttpClientRequest.setHeader(
              "Accept",
              "application/vnd.github+json"
            ),
            HttpClientRequest.setHeader("User-Agent", "nestor-control-plane")
          );
          const issued = yield* executeOptionalJsonRequest(
            request,
            InstallationTokenResponseSchema,
            NO_EMPTY_STATUSES
          );
          if (issued === null) {
            return yield* Effect.fail(
              upstreamError(
                502,
                "GitHub installation token request unexpectedly returned empty."
              )
            );
          }
          const parsedExpiryMs = Date.parse(issued.expires_at);
          if (!Number.isFinite(parsedExpiryMs)) {
            return yield* Effect.fail(
              upstreamError(
                502,
                `GitHub installation token returned invalid expires_at "${issued.expires_at}".`
              )
            );
          }
          yield* Ref.set(tokenRef, {
            expiresAtMs: parsedExpiryMs,
            token: issued.token,
          });
          return issued.token;
        })
      );

    return {
      baseUrl,
      getInstallationToken,
      sendAuthorizedJson: (buildRequest, schema) =>
        getInstallationToken.pipe(
          Effect.flatMap(buildRequest),
          Effect.flatMap((request) =>
            executeOptionalJsonRequest(request, schema, NO_EMPTY_STATUSES)
          ),
          Effect.flatMap((decoded) =>
            decoded === null
              ? Effect.fail(
                  upstreamError(502, "GitHub JSON response unexpectedly empty.")
                )
              : Effect.succeed(decoded)
          )
        ),
      sendAuthorizedOptionalJson: (buildRequest, schema, emptyStatuses) =>
        getInstallationToken.pipe(
          Effect.flatMap(buildRequest),
          Effect.flatMap((request) =>
            executeOptionalJsonRequest(request, schema, emptyStatuses)
          )
        ),
    };
  });
}

function isWorkspaceManifestPath(path: string): boolean {
  if (path === ".moon/workspace.yml") {
    return true;
  }
  const segments = path.split("/");
  const basename = segments.at(-1);
  if (basename === undefined || !WORKSPACE_MANIFEST_BASENAMES.has(basename)) {
    return false;
  }
  const dirSegments = segments.slice(0, -1);
  return !dirSegments.some((segment) => IGNORED_MANIFEST_SEGMENTS.has(segment));
}

function selectManifestPaths(
  entries: readonly (typeof GitTreeEntrySchema.Type)[]
): readonly string[] {
  return entries
    .filter(
      (entry) => entry.type === "blob" && isWorkspaceManifestPath(entry.path)
    )
    .map((entry) => entry.path)
    .toSorted(
      (left, right) =>
        left.split("/").length - right.split("/").length ||
        left.localeCompare(right)
    )
    .slice(0, MAX_WORKSPACE_MANIFESTS);
}

interface ManifestBlobsQuery {
  readonly aliases: readonly {
    readonly alias: string;
    readonly path: string;
  }[];
  readonly query: string;
  readonly variables: Record<string, string>;
}

function buildManifestBlobsQuery(
  owner: string,
  name: string,
  branch: string,
  paths: readonly string[]
): ManifestBlobsQuery {
  const variableDecls: string[] = ["$owner: String!", "$name: String!"];
  const fields: string[] = [];
  const aliases: { readonly alias: string; readonly path: string }[] = [];
  const variableEntries: [string, string][] = [
    ["name", name],
    ["owner", owner],
  ];

  for (const [index, path] of paths.entries()) {
    const alias = `f${index}`;
    const varName = `e${index}`;
    aliases.push({ alias, path });
    variableDecls.push(`$${varName}: String!`);
    fields.push(
      `${alias}: object(expression: $${varName}) { ... on Blob { text } }`
    );
    variableEntries.push([varName, `${branch}:${path}`]);
  }

  return {
    aliases,
    query: `query NestorManifestBlobs(${variableDecls.join(", ")}) {\n  repository(owner: $owner, name: $name) {\n    ${fields.join("\n    ")}\n  }\n}`,
    variables: Object.fromEntries(variableEntries),
  };
}

/** GitHub App client service for batched GraphQL reads and release/PR writes. */
export class GitHubClient extends Context.Service<
  GitHubClient,
  {
    readonly addIssueComment: (
      input: AddIssueCommentInput
    ) => Effect.Effect<
      AddIssueCommentOutput,
      NestorUpstreamError | NestorValidationError
    >;
    readonly addLabels: (
      input: AddLabelsInput
    ) => Effect.Effect<
      readonly string[],
      NestorUpstreamError | NestorValidationError
    >;
    readonly enablePullRequestAutoMerge: (
      input: EnableAutoMergeInput
    ) => Effect.Effect<EnableAutoMergeOutput, NestorUpstreamError>;
    readonly fetchRepoReleases: (
      repo: string
    ) => Effect.Effect<
      GitHubReleasesMetrics,
      NestorUpstreamError | NestorValidationError
    >;
    readonly fetchRepoSnapshots: (
      repos: readonly string[],
      options?: {
        readonly conventions?: ConventionsConfig;
        readonly includeDiffs?: boolean;
        readonly trackedPrNumbersByRepo?: ReadonlyMap<
          string,
          ReadonlySet<number>
        >;
      }
    ) => Effect.Effect<
      readonly GitHubRepoSnapshot[],
      NestorUpstreamError | NestorValidationError
    >;
    readonly fetchRepoTraffic: (
      repo: string
    ) => Effect.Effect<
      GitHubTrafficSummary,
      NestorUpstreamError | NestorValidationError
    >;
  }
>()("nestor/GitHubClient") {}

/** Build a live or test-client-backed GitHubClient Effect layer. */
function resolveSnapshotConventions(options?: {
  readonly conventions?: ConventionsConfig;
}): ConventionsConfig {
  return options?.conventions ?? DEFAULT_CONVENTIONS_CONFIG;
}

export function githubClientLayer(
  config: GitHubAppConfig
): Layer.Layer<
  GitHubClient,
  never,
  HttpClient.HttpClient | GitHubAppJwtSigner
> {
  return Layer.effect(
    GitHubClient,
    Effect.gen(function* () {
      const { baseUrl, sendAuthorizedJson, sendAuthorizedOptionalJson } =
        yield* createAuthorizedGitHubRequester(config);

      return GitHubClient.of({
        addIssueComment: (input) =>
          splitOwnerRepo(input.repo).pipe(
            Effect.flatMap(({ name, owner }) =>
              sendAuthorizedJson(
                (token) =>
                  makePostRequest(
                    `${baseUrl}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/issues/${input.issueNumber}/comments`,
                    token,
                    { body: input.body }
                  ),
                CommentResponseSchema
              )
            ),
            Effect.map((comment) => ({
              id: comment.id,
              url: comment.html_url,
            }))
          ),

        addLabels: (input) =>
          splitOwnerRepo(input.repo).pipe(
            Effect.flatMap(({ name, owner }) =>
              sendAuthorizedJson(
                (token) =>
                  makePostRequest(
                    `${baseUrl}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/issues/${input.issueNumber}/labels`,
                    token,
                    { labels: [...input.labels] }
                  ),
                LabelsResponseSchema
              )
            ),
            Effect.map((labels) => labels.map((entry) => entry.name))
          ),

        enablePullRequestAutoMerge: (input) =>
          Effect.gen(function* () {
            const variables = {
              expectedHeadOid: input.expectedHeadOid,
              mergeMethod: "SQUASH",
              pullRequestId: input.pullRequestId,
            };
            const payload = yield* sendAuthorizedJson(
              (token) =>
                makePostRequest(`${baseUrl}/graphql`, token, {
                  query: ENABLE_AUTO_MERGE_MUTATION,
                  variables,
                }),
              EnableAutoMergeResponseSchema
            );
            if (payload.errors !== undefined && payload.errors.length > 0) {
              const combined = payload.errors
                .map((entry) => entry.message)
                .join("; ");
              if (/in clean status/iu.test(combined)) {
                const mergePayload = yield* sendAuthorizedJson(
                  (token) =>
                    makePostRequest(`${baseUrl}/graphql`, token, {
                      query: MERGE_PULL_REQUEST_MUTATION,
                      variables,
                    }),
                  MergePullRequestResponseSchema
                );
                if (
                  mergePayload.errors !== undefined &&
                  mergePayload.errors.length > 0
                ) {
                  return yield* Effect.fail(
                    upstreamError(
                      422,
                      mergePayload.errors
                        .map((entry) => entry.message)
                        .join("; ")
                    )
                  );
                }
                const mergedPr =
                  mergePayload.data?.mergePullRequest?.pullRequest;
                if (mergedPr === undefined) {
                  return yield* Effect.fail(
                    upstreamError(
                      502,
                      "GitHub mergePullRequest returned no pullRequest payload."
                    )
                  );
                }
                return {
                  enabledAt: mergedPr.mergedAt,
                  mergeMethod: "SQUASH",
                  number: mergedPr.number,
                  pullRequestId: mergedPr.id,
                };
              }
              return yield* Effect.fail(upstreamError(422, combined));
            }
            const pr = payload.data?.enablePullRequestAutoMerge?.pullRequest;
            if (pr === undefined) {
              return yield* Effect.fail(
                upstreamError(
                  502,
                  "GitHub enablePullRequestAutoMerge returned no pullRequest payload."
                )
              );
            }
            return {
              enabledAt: pr.autoMergeRequest?.enabledAt ?? null,
              mergeMethod: pr.autoMergeRequest?.mergeMethod ?? "SQUASH",
              number: pr.number,
              pullRequestId: pr.id,
            };
          }),

        fetchRepoReleases: (repo) =>
          Effect.gen(function* () {
            const { name, owner } = yield* splitOwnerRepo(repo);
            const url = `${baseUrl}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/releases?per_page=100`;
            const releases = yield* sendAuthorizedOptionalJson(
              (token) => Effect.succeed(makeGetRequest(url, token)),
              RepoReleasesResponseSchema,
              TREE_EMPTY_STATUSES
            );
            if (releases === null) {
              return { releaseCount: 0, totalAssetDownloads: 0 };
            }
            let totalAssetDownloads = 0;
            for (const release of releases) {
              for (const asset of release.assets ?? []) {
                totalAssetDownloads += asset.download_count;
              }
            }
            return {
              releaseCount: releases.length,
              totalAssetDownloads,
            };
          }),

        fetchRepoSnapshots: (repos, options) =>
          Effect.gen(function* () {
            if (repos.length === 0) {
              return [];
            }
            const parsedRepos: OwnerRepoSlug[] = [];
            for (const repo of repos) {
              parsedRepos.push(yield* splitOwnerRepo(repo));
            }
            const conventions = resolveSnapshotConventions(options);
            const isolatePerRepo = parsedRepos.length > 1;
            const results: GitHubRepoSnapshot[] = [];
            const skippedErrors: string[] = [];
            for (
              let start = 0;
              start < parsedRepos.length;
              start += GRAPHQL_BATCH_SIZE
            ) {
              const chunk = parsedRepos.slice(
                start,
                start + GRAPHQL_BATCH_SIZE
              );
              const { aliases, query, variables } = buildBatchQuery(chunk);
              const responsePayload = yield* sendAuthorizedJson(
                (token) =>
                  makePostRequest(`${baseUrl}/graphql`, token, {
                    query,
                    variables,
                  }),
                RawBatchResponseSchema
              );
              let erroredAliases: ReadonlySet<string> = new Set();
              if (
                responsePayload.errors !== undefined &&
                responsePayload.errors.length > 0
              ) {
                const {
                  allMessages,
                  erroredAliases: chunkErroredAliases,
                  unattributedMessages,
                } = partitionBatchGraphQlErrors(
                  responsePayload.errors,
                  aliases
                );
                if (!isolatePerRepo || unattributedMessages.length > 0) {
                  return yield* Effect.fail(
                    upstreamError(502, allMessages.join("; "))
                  );
                }
                erroredAliases = chunkErroredAliases;
                skippedErrors.push(...allMessages);
              }
              const data = responsePayload.data ?? {};
              for (const [aliasIndex, alias] of aliases.entries()) {
                if (erroredAliases.has(alias)) {
                  continue;
                }
                const rawRepoValue = data[alias];
                if (rawRepoValue === undefined || rawRepoValue === null) {
                  const requestedSlug = chunk[aliasIndex]?.fullName ?? alias;
                  const missingMessage = `GitHub returned no repository for "${requestedSlug}".`;
                  if (!isolatePerRepo) {
                    return yield* Effect.fail(
                      upstreamError(404, missingMessage)
                    );
                  }
                  skippedErrors.push(missingMessage);
                  continue;
                }
                const rawRepo = yield* decodeRawRepository(rawRepoValue).pipe(
                  Effect.mapError((cause) =>
                    upstreamError(
                      502,
                      `Failed to decode GitHub repository snapshot for "${chunk[aliasIndex]?.fullName ?? alias}": ${String(cause)}`
                    )
                  )
                );
                const snapshot = mapRawRepository(
                  rawRepo,
                  conventions.renovatePreset
                );
                const trackedPrNumbers = options?.trackedPrNumbersByRepo?.get(
                  snapshot.repo
                );
                const pullRequests = yield* Effect.all(
                  snapshot.pullRequests.map((pr, index) =>
                    Effect.gen(function* () {
                      const raw = rawRepo.pullRequests.nodes[index];
                      const trackedByNestorLedger =
                        trackedPrNumbers?.has(pr.number) === true;
                      if (
                        options?.includeDiffs !== true ||
                        raw?.baseRefOid === undefined ||
                        raw.author === null ||
                        (isRenovateAuthor(pr.authorLogin) &&
                          (raw.author.__typename !== "Bot" ||
                            raw.author.login !== "renovate")) ||
                        raw.reviewThreads.pageInfo?.hasNextPage !== false ||
                        pr.baseRefName !== snapshot.defaultBranch ||
                        !shouldFetchPrDiff(pr, {
                          conventions,
                          trackedByNestorLedger,
                        })
                      ) {
                        return pr;
                      }
                      const url = `${baseUrl}/repos/${snapshot.repo}/compare/${raw.baseRefOid}...${pr.headRefOid}`;
                      const comparison = yield* sendAuthorizedJson(
                        (token) => Effect.succeed(makeGetRequest(url, token)),
                        PullRequestComparison
                      ).pipe(Effect.result);
                      const diff = Result.isSuccess(comparison)
                        ? completeDiff(pr, comparison.success)
                        : null;
                      return diff === null ? pr : { ...pr, diff };
                    })
                  )
                );
                results.push({ ...snapshot, pullRequests });
              }
            }
            if (results.length === 0 && skippedErrors.length > 0) {
              return yield* Effect.fail(
                upstreamError(502, skippedErrors.join("; "))
              );
            }
            return results;
          }),

        fetchRepoTraffic: (repo) =>
          Effect.gen(function* () {
            const { name, owner } = yield* splitOwnerRepo(repo);
            const prefix = `${baseUrl}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/traffic`;
            const [viewsResult, clonesResult] = yield* Effect.all([
              sendAuthorizedJson(
                (token) =>
                  Effect.succeed(makeGetRequest(`${prefix}/views`, token)),
                TrafficViewsResponseSchema
              ).pipe(Effect.result),
              sendAuthorizedJson(
                (token) =>
                  Effect.succeed(makeGetRequest(`${prefix}/clones`, token)),
                TrafficClonesResponseSchema
              ).pipe(Effect.result),
            ]);
            if (
              Result.isFailure(viewsResult) &&
              Result.isFailure(clonesResult)
            ) {
              return yield* Effect.fail(viewsResult.failure);
            }
            const partialErrors: GitHubTrafficPartialError[] = [];
            if (Result.isFailure(viewsResult)) {
              partialErrors.push({
                endpoint: "views",
                message: viewsResult.failure.message,
              });
            }
            if (Result.isFailure(clonesResult)) {
              partialErrors.push({
                endpoint: "clones",
                message: clonesResult.failure.message,
              });
            }
            const baseSummary = {
              clones: Result.isSuccess(clonesResult)
                ? normalizeTrafficDays(clonesResult.success.clones)
                : [],
              views: Result.isSuccess(viewsResult)
                ? normalizeTrafficDays(viewsResult.success.views)
                : [],
            };
            return partialErrors.length === 0
              ? baseSummary
              : { ...baseSummary, partialErrors };
          }),
      });
    })
  );
}

const TREE_EMPTY_STATUSES = new Set([404, 409]);

/** Live GitHub API implementation of `WorkspaceFileFetcher` using git trees + batched GraphQL blob reads. */
export function githubWorkspaceFileFetcherLayer(
  config: GitHubAppConfig
): Layer.Layer<
  WorkspaceFileFetcher,
  never,
  HttpClient.HttpClient | GitHubAppJwtSigner
> {
  return Layer.effect(
    WorkspaceFileFetcher,
    Effect.gen(function* () {
      const { baseUrl, sendAuthorizedJson, sendAuthorizedOptionalJson } =
        yield* createAuthorizedGitHubRequester(config);

      return WorkspaceFileFetcher.of({
        listPackageManifests: (repo, defaultBranch) =>
          Effect.gen(function* () {
            const { name, owner } = yield* splitOwnerRepo(repo);
            const branch = defaultBranch.trim();
            if (branch.length === 0) {
              return [];
            }
            const treeUrl = `${baseUrl}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/git/trees/${encodeURIComponent(branch)}?recursive=1`;
            const treeResponse = yield* sendAuthorizedOptionalJson(
              (token) => Effect.succeed(makeGetRequest(treeUrl, token)),
              GitTreeResponseSchema,
              TREE_EMPTY_STATUSES
            );
            if (treeResponse === null) {
              return [];
            }
            const manifestPaths = selectManifestPaths(treeResponse.tree);
            if (manifestPaths.length === 0) {
              return [];
            }

            const { aliases, query, variables } = buildManifestBlobsQuery(
              owner,
              name,
              branch,
              manifestPaths
            );
            const blobsPayload = yield* sendAuthorizedJson(
              (token) =>
                makePostRequest(`${baseUrl}/graphql`, token, {
                  query,
                  variables,
                }),
              RawManifestBlobsResponseSchema
            );
            if (
              blobsPayload.errors !== undefined &&
              blobsPayload.errors.length > 0
            ) {
              return yield* Effect.fail(
                upstreamError(
                  502,
                  blobsPayload.errors.map((entry) => entry.message).join("; ")
                )
              );
            }
            const repoBlobs = blobsPayload.data?.repository ?? null;
            if (repoBlobs === null) {
              return [];
            }

            const manifests: DiscoveredManifestFile[] = [];
            for (const { alias, path } of aliases) {
              const text = repoBlobs[alias]?.text;
              if (Predicate.isString(text)) {
                manifests.push({ content: text, path });
              }
            }
            return manifests;
          }),
      });
    })
  );
}
