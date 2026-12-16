import type { ClaimedJob, ModelCandidate } from "@nestor/acidcat/nestor";
import { Context, Effect, Layer, Ref, Schema } from "effect";

import { CommandRunner } from "./command-runner.ts";
import {
  OrchestratorHarness,
  buildCorrelationTag,
  buildSessionBranchName,
  buildSessionTitle,
  resolveLocalRepoPath,
} from "./harness.ts";
import type { HarnessComposerOptions } from "./harness.ts";
import {
  LaptopOrchestratorPort,
  OrchestratorAdapterErrorSchema,
} from "./orchestrator-adapter.ts";
import type {
  ExistingPullRequestRef,
  OrchestratorAdapterError,
} from "./orchestrator-adapter.ts";

/** Shared forge PR inspection boundary decoupled from whichever local harness runs the coding session. */
export class PullRequestInspector extends Context.Service<
  PullRequestInspector,
  {
    readonly findExistingPrByClientRequestId: (
      repo: string,
      clientRequestId: string
    ) => Effect.Effect<ExistingPullRequestRef | null, OrchestratorAdapterError>;
    readonly verifyIssueIsTrustedOwner: (
      repo: string,
      refNumber: number
    ) => Effect.Effect<boolean, OrchestratorAdapterError>;
    readonly verifyPullRequestIsInternal: (
      repo: string,
      refNumber: number
    ) => Effect.Effect<boolean, OrchestratorAdapterError>;
  }
>()("nestor/PullRequestInspector") {}

const INTERNAL_AUTHOR_ASSOCIATIONS = new Set([
  "COLLABORATOR",
  "MEMBER",
  "OWNER",
]);

const KNOWN_INTERNAL_BOTS = new Set([
  "heb-release",
  "heb-release[bot]",
  "app/heb-release",
  "kazix",
  "kazix[bot]",
  "app/kazix",
  "kazix-app",
  "kazix-app[bot]",
  "app/kazix-app",
  "renovate",
  "renovate[bot]",
  "app/renovate",
]);

const KNOWN_TRUSTED_ISSUE_BOTS = new Set([
  "heb-release",
  "heb-release[bot]",
  "app/heb-release",
]);

const SLUG_SEGMENT_PATTERN = /^[A-Za-z0-9._-]+$/u;

const GhRestIssueSchema = Schema.Struct({
  author_association: Schema.String,
  user: Schema.NullOr(
    Schema.Struct({
      login: Schema.String,
    })
  ),
});

const GhRestIssueJsonSchema = Schema.fromJsonString(GhRestIssueSchema);

const GhRestRepoRefSchema = Schema.Struct({
  full_name: Schema.String,
});

const GhRestPullRequestSchema = Schema.Struct({
  state: Schema.optionalKey(Schema.Literals(["closed", "open"])),
  merged_at: Schema.optionalKey(Schema.NullOr(Schema.String)),
  author_association: Schema.String,
  base: Schema.Struct({
    repo: GhRestRepoRefSchema,
  }),
  body: Schema.NullOr(Schema.String),
  head: Schema.Struct({
    repo: Schema.NullOr(GhRestRepoRefSchema),
    sha: Schema.String,
  }),
  number: Schema.Number,
  title: Schema.String,
  user: Schema.NullOr(
    Schema.Struct({
      login: Schema.String,
    })
  ),
});

const GhRestPullRequestJsonSchema = Schema.fromJsonString(
  GhRestPullRequestSchema
);

const GhRestPullRequestListJsonSchema = Schema.fromJsonString(
  Schema.Array(GhRestPullRequestSchema)
);

const THREAD_REF_PATTERN = /ThreadRef:\s*(?<threadRef>\S+)/u;

interface RepoOwnerName {
  readonly name: string;
  readonly owner: string;
}

function parseRepoSlug(repo: string): RepoOwnerName | null {
  const parts = repo.split("/");
  if (parts.length !== 2) {
    return null;
  }
  const [owner, name] = parts;
  if (
    owner === undefined ||
    name === undefined ||
    !SLUG_SEGMENT_PATTERN.test(owner) ||
    !SLUG_SEGMENT_PATTERN.test(name) ||
    owner === "." ||
    owner === ".." ||
    name === "." ||
    name === ".."
  ) {
    return null;
  }
  return { name, owner };
}

function isInternalRestPr(pr: typeof GhRestPullRequestSchema.Type): boolean {
  if (
    pr.head.repo === null ||
    pr.head.repo.full_name.toLowerCase() !==
      pr.base.repo.full_name.toLowerCase()
  ) {
    return false;
  }
  if (INTERNAL_AUTHOR_ASSOCIATIONS.has(pr.author_association)) {
    return true;
  }
  return pr.user !== null && KNOWN_INTERNAL_BOTS.has(pr.user.login);
}

function isTrustedOwnerRestIssue(
  owner: string,
  issue: typeof GhRestIssueSchema.Type
): boolean {
  if (issue.user === null) {
    return false;
  }
  const { login } = issue.user;
  if (KNOWN_TRUSTED_ISSUE_BOTS.has(login)) {
    return true;
  }
  return (
    issue.author_association === "OWNER" &&
    login.toLowerCase() === owner.toLowerCase()
  );
}

function toAdapterError(
  context: string,
  cause: unknown
): OrchestratorAdapterError {
  const detail = cause instanceof Error ? cause.message : String(cause);
  return OrchestratorAdapterErrorSchema.make({
    message: `${context}: ${detail}`,
  });
}

function extractThreadRef(body: string | null): string | null {
  if (body === null) {
    return null;
  }
  const match = THREAD_REF_PATTERN.exec(body);
  return match?.groups?.threadRef ?? null;
}

function matchesClientRequest(
  item: typeof GhRestPullRequestSchema.Type,
  clientRequestId: string,
  correlationTag: string
): boolean {
  if (
    item.state === "closed" &&
    (item.merged_at === null || item.merged_at === undefined)
  ) {
    return false;
  }
  const body = item.body ?? "";
  return (
    body.includes(clientRequestId) ||
    item.title.includes(clientRequestId) ||
    body.includes(correlationTag) ||
    item.title.includes(correlationTag)
  );
}

function requireRepoSlug(
  repo: string
): Effect.Effect<RepoOwnerName, OrchestratorAdapterError> {
  const slug = parseRepoSlug(repo);
  if (slug === null) {
    return Effect.fail(
      OrchestratorAdapterErrorSchema.make({
        message: `Invalid repository slug "${repo}" for GitHub API inspection.`,
      })
    );
  }
  return Effect.succeed(slug);
}

function checkPullRequestIsInternal(
  runner: CommandRunner["Service"],
  repo: string,
  refNumber: number
): Effect.Effect<boolean, OrchestratorAdapterError> {
  return Effect.gen(function* () {
    const slug = yield* requireRepoSlug(repo);
    const output = yield* runner
      .run({
        args: [
          "api",
          `repos/${slug.owner}/${slug.name}/pulls/${String(refNumber)}`,
        ],
        command: "gh",
      })
      .pipe(
        Effect.mapError((cause) =>
          toAdapterError(
            `gh api pull inspection failed for ${repo}#${String(refNumber)}`,
            cause
          )
        )
      );
    if (output.exitCode !== 0) {
      return yield* Effect.fail(
        OrchestratorAdapterErrorSchema.make({
          message: `gh api pull inspection failed closed for ${repo}#${String(refNumber)} (exit ${String(output.exitCode)}): ${output.stderr.trim()}`,
        })
      );
    }
    // BOUNDARY: Untrusted GitHub REST PR metadata decoded via Effect Schema.
    const metadata = yield* Schema.decodeUnknownEffect(
      GhRestPullRequestJsonSchema
    )(output.stdout).pipe(
      Effect.mapError((cause) =>
        toAdapterError(
          `Invalid gh api pull JSON for ${repo}#${String(refNumber)}`,
          cause
        )
      )
    );
    return isInternalRestPr(metadata);
  });
}

function checkIssueIsTrustedOwner(
  runner: CommandRunner["Service"],
  repo: string,
  refNumber: number
): Effect.Effect<boolean, OrchestratorAdapterError> {
  return Effect.gen(function* () {
    const slug = yield* requireRepoSlug(repo);
    const output = yield* runner
      .run({
        args: [
          "api",
          `repos/${slug.owner}/${slug.name}/issues/${String(refNumber)}`,
        ],
        command: "gh",
      })
      .pipe(
        Effect.mapError((cause) =>
          toAdapterError(
            `gh api issue inspection failed for ${repo}#${String(refNumber)}`,
            cause
          )
        )
      );
    if (output.exitCode !== 0) {
      return yield* Effect.fail(
        OrchestratorAdapterErrorSchema.make({
          message: `gh api issue inspection failed closed for ${repo}#${String(refNumber)} (exit ${String(output.exitCode)}): ${output.stderr.trim()}`,
        })
      );
    }
    // BOUNDARY: Untrusted GitHub REST issue metadata decoded via Effect Schema.
    const metadata = yield* Schema.decodeUnknownEffect(GhRestIssueJsonSchema)(
      output.stdout
    ).pipe(
      Effect.mapError((cause) =>
        toAdapterError(
          `Invalid gh api issue JSON for ${repo}#${String(refNumber)}`,
          cause
        )
      )
    );
    return isTrustedOwnerRestIssue(slug.owner, metadata);
  });
}

/** Shared `PullRequestInspector` over `gh api` REST pull endpoints (never checks out fork/external PRs). */
export const githubCliPullRequestInspectorLayer: Layer.Layer<
  PullRequestInspector,
  never,
  CommandRunner
> = Layer.effect(
  PullRequestInspector,
  Effect.gen(function* () {
    const runner = yield* CommandRunner;

    return PullRequestInspector.of({
      findExistingPrByClientRequestId: (repo, clientRequestId) =>
        Effect.gen(function* () {
          const slug = yield* requireRepoSlug(repo);
          const output = yield* runner
            .run({
              args: [
                "api",
                `repos/${slug.owner}/${slug.name}/pulls?state=all&per_page=50`,
              ],
              command: "gh",
            })
            .pipe(
              Effect.mapError((cause) =>
                toAdapterError(`gh api pulls list failed for ${repo}`, cause)
              )
            );
          if (output.exitCode !== 0) {
            return yield* Effect.fail(
              OrchestratorAdapterErrorSchema.make({
                message: `gh api pulls list failed for ${repo} (exit ${String(output.exitCode)}): ${output.stderr.trim()}`,
              })
            );
          }
          // BOUNDARY: Untrusted GitHub REST JSON array decoded via Effect Schema before reading PR fields.
          const items = yield* Schema.decodeUnknownEffect(
            GhRestPullRequestListJsonSchema
          )(output.stdout).pipe(
            Effect.mapError((cause) =>
              toAdapterError(`Invalid gh api pulls JSON for ${repo}`, cause)
            )
          );
          const correlationTag = buildCorrelationTag(clientRequestId);
          const matched = items.find((item) =>
            matchesClientRequest(item, clientRequestId, correlationTag)
          );
          if (matched === undefined) {
            return null;
          }
          const result: ExistingPullRequestRef = {
            headSha: matched.head.sha,
            isExternalContributor: !isInternalRestPr(matched),
            number: matched.number,
            threadRef: extractThreadRef(matched.body),
            title: matched.title,
          };
          return result;
        }),
      verifyIssueIsTrustedOwner: (repo, refNumber) =>
        checkIssueIsTrustedOwner(runner, repo, refNumber),
      verifyPullRequestIsInternal: (repo, refNumber) =>
        checkPullRequestIsInternal(runner, repo, refNumber),
    });
  })
);

interface LaunchedSessionContext {
  readonly job: ClaimedJob;
  readonly model: ModelCandidate;
}

function resolveSessionModel(
  harnessName: string,
  sessionContext: LaunchedSessionContext | null,
  job?: ClaimedJob
): ModelCandidate {
  if (sessionContext !== null) {
    return sessionContext.model;
  }
  if (job?.kind === "review" && job.reviewModel !== null) {
    return job.reviewModel;
  }
  if (job?.assignedModel !== null && job?.assignedModel !== undefined) {
    return job.assignedModel;
  }
  return {
    family: "unknown",
    model: "unknown",
    options: {},
    provider: harnessName,
  };
}

/** Compose any `OrchestratorHarness` with `PullRequestInspector` (`gh`) into `LaptopOrchestratorPort`. */
export function laptopOrchestratorFromHarnessLayer(
  options: HarnessComposerOptions
): Layer.Layer<
  LaptopOrchestratorPort,
  never,
  OrchestratorHarness | PullRequestInspector
> {
  const defaultBaseBranch = options.defaultBaseBranch ?? "main";
  return Layer.effect(
    LaptopOrchestratorPort,
    Effect.gen(function* () {
      const harness = yield* OrchestratorHarness;
      const prInspector = yield* PullRequestInspector;
      const launchedSessions = yield* Ref.make(
        new Map<string, LaunchedSessionContext>()
      );

      return LaptopOrchestratorPort.of({
        findExistingPrByClientRequestId: (repo, clientRequestId) =>
          prInspector.findExistingPrByClientRequestId(repo, clientRequestId),
        findExistingThreadByClientRequestId: (repo, clientRequestId) =>
          Effect.gen(function* () {
            const repoPath = resolveLocalRepoPath(options.reposRoot, repo);
            if (repoPath === null) {
              return yield* Effect.fail(
                OrchestratorAdapterErrorSchema.make({
                  message: `Invalid repository slug "${repo}" for local path resolution.`,
                })
              );
            }
            return yield* harness.findExistingSession(
              repoPath,
              buildCorrelationTag(clientRequestId)
            );
          }),
        launchWorktreeThread: (request) =>
          Effect.gen(function* () {
            const repoPath = resolveLocalRepoPath(
              options.reposRoot,
              request.job.repo
            );
            if (repoPath === null) {
              return yield* Effect.fail(
                OrchestratorAdapterErrorSchema.make({
                  message: `Invalid repository slug "${request.job.repo}" for local path resolution.`,
                })
              );
            }
            const correlationTag = buildCorrelationTag(request.clientRequestId);
            const runtimeMode =
              request.job.kind === "issue" &&
              request.job.issueTrust?.executionProfile ===
                "restricted_untrusted"
                ? ("approval-required" as const)
                : (request.runtimeMode ?? ("full-access" as const));
            const result = yield* harness.launchSession({
              baseBranch: defaultBaseBranch,
              branchName: buildSessionBranchName(correlationTag),
              clientRequestId: request.clientRequestId,
              correlationTag,
              job: request.job,
              model: request.model,
              prompt: request.prompt,
              repoPath,
              runtimeMode,
              title: buildSessionTitle(request.job, correlationTag),
            });
            yield* Ref.update(
              launchedSessions,
              (current) =>
                new Map([
                  ...current,
                  [
                    result.threadRef,
                    { job: request.job, model: request.model },
                  ],
                ])
            );
            return result;
          }),
        readThreadOutcome: (threadRef, explicitJob) =>
          Effect.gen(function* () {
            const sessionContext = yield* Ref.modify(
              launchedSessions,
              (current) => {
                const existing = current.get(threadRef);
                const next = new Map(current);
                next.delete(threadRef);
                return [existing ?? null, next] as const;
              }
            );
            const job = sessionContext?.job ?? explicitJob;
            const model = resolveSessionModel(
              harness.name,
              sessionContext,
              job
            );
            const outcome = yield* harness.waitForSessionOutcome(
              threadRef,
              model,
              job
            );
            if (
              job !== undefined &&
              job.kind !== "review" &&
              (outcome.outcome === "done" || outcome.outcome === "pr_opened") &&
              (outcome.headSha === null || outcome.refNumber === null)
            ) {
              const matchedPr =
                yield* prInspector.findExistingPrByClientRequestId(
                  job.repo,
                  job.clientRequestId
                );
              if (
                matchedPr !== null &&
                matchedPr.isExternalContributor !== true
              ) {
                return {
                  headSha: matchedPr.headSha,
                  outcome: "pr_opened",
                  refNumber: matchedPr.number,
                  summary: outcome.summary,
                };
              }
            }
            return outcome;
          }),
        verifyIssueIsTrustedOwner: (repo, refNumber) =>
          prInspector.verifyIssueIsTrustedOwner(repo, refNumber),
        verifyPullRequestIsInternal: (repo, refNumber) =>
          prInspector.verifyPullRequestIsInternal(repo, refNumber),
      });
    })
  );
}
