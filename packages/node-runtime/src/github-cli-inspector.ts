import type { ModelCandidate } from "@nestor/acidcat/nestor";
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

const GhPrViewJsonSchema = Schema.fromJsonString(
  Schema.Struct({
    authorAssociation: Schema.String,
    isCrossRepository: Schema.Boolean,
  })
);

const GhPrListItemSchema = Schema.Struct({
  authorAssociation: Schema.String,
  body: Schema.NullOr(Schema.String),
  headRefOid: Schema.String,
  isCrossRepository: Schema.Boolean,
  number: Schema.Number,
  title: Schema.String,
});

const GhPrListJsonSchema = Schema.fromJsonString(
  Schema.Array(GhPrListItemSchema)
);

const THREAD_REF_PATTERN = /ThreadRef:\s*(?<threadRef>\S+)/u;

function isInternalPr(meta: {
  readonly authorAssociation: string;
  readonly isCrossRepository: boolean;
}): boolean {
  return (
    !meta.isCrossRepository &&
    INTERNAL_AUTHOR_ASSOCIATIONS.has(meta.authorAssociation)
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
  item: typeof GhPrListItemSchema.Type,
  clientRequestId: string,
  correlationTag: string
): boolean {
  const body = item.body ?? "";
  return (
    body.includes(clientRequestId) ||
    item.title.includes(clientRequestId) ||
    body.includes(correlationTag) ||
    item.title.includes(correlationTag)
  );
}

/** Shared `PullRequestInspector` over `gh pr view` and `gh pr list` (never checks out fork/external PRs). */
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
          const output = yield* runner
            .run({
              args: [
                "pr",
                "list",
                "--repo",
                repo,
                "--state",
                "all",
                "--limit",
                "50",
                "--json",
                "number,title,headRefOid,isCrossRepository,authorAssociation,body",
              ],
              command: "gh",
            })
            .pipe(
              Effect.mapError((cause) =>
                toAdapterError(`gh pr list failed for ${repo}`, cause)
              )
            );
          if (output.exitCode !== 0) {
            return yield* Effect.fail(
              OrchestratorAdapterErrorSchema.make({
                message: `gh pr list failed for ${repo} (exit ${String(output.exitCode)}): ${output.stderr.trim()}`,
              })
            );
          }
          // BOUNDARY: Untrusted GitHub CLI JSON output decoded via Effect Schema before reading PR fields.
          const items = yield* Schema.decodeUnknownEffect(GhPrListJsonSchema)(
            output.stdout
          ).pipe(
            Effect.mapError((cause) =>
              toAdapterError(`Invalid gh pr list JSON for ${repo}`, cause)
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
            headSha: matched.headRefOid,
            isExternalContributor: !isInternalPr(matched),
            number: matched.number,
            threadRef: extractThreadRef(matched.body),
            title: matched.title,
          };
          return result;
        }),
      verifyPullRequestIsInternal: (repo, refNumber) =>
        Effect.gen(function* () {
          const output = yield* runner
            .run({
              args: [
                "pr",
                "view",
                String(refNumber),
                "--repo",
                repo,
                "--json",
                "isCrossRepository,authorAssociation",
              ],
              command: "gh",
            })
            .pipe(
              Effect.mapError((cause) =>
                toAdapterError(
                  `gh pr view failed for ${repo}#${String(refNumber)}`,
                  cause
                )
              )
            );
          if (output.exitCode !== 0) {
            return yield* Effect.fail(
              OrchestratorAdapterErrorSchema.make({
                message: `gh pr view failed closed for ${repo}#${String(refNumber)} (exit ${String(output.exitCode)}): ${output.stderr.trim()}`,
              })
            );
          }
          // BOUNDARY: Untrusted GitHub CLI PR metadata decoded via Effect Schema.
          const metadata = yield* Schema.decodeUnknownEffect(
            GhPrViewJsonSchema
          )(output.stdout).pipe(
            Effect.mapError((cause) =>
              toAdapterError(
                `Invalid gh pr view JSON for ${repo}#${String(refNumber)}`,
                cause
              )
            )
          );
          return isInternalPr(metadata);
        }),
    });
  })
);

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
      const launchedModels = yield* Ref.make(new Map<string, ModelCandidate>());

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
            const result = yield* harness.launchSession({
              baseBranch: defaultBaseBranch,
              branchName: buildSessionBranchName(correlationTag),
              clientRequestId: request.clientRequestId,
              correlationTag,
              job: request.job,
              model: request.model,
              prompt: request.prompt,
              repoPath,
              title: buildSessionTitle(request.job, correlationTag),
            });
            yield* Ref.update(
              launchedModels,
              (current) =>
                new Map([...current, [result.threadRef, request.model]])
            );
            return result;
          }),
        readThreadOutcome: (threadRef) =>
          Effect.gen(function* () {
            const model = yield* Ref.modify(launchedModels, (current) => {
              const existing = current.get(threadRef);
              const next = new Map(current);
              next.delete(threadRef);
              return [
                existing ?? {
                  family: "unknown",
                  model: "unknown",
                  options: {},
                  provider: harness.name,
                },
                next,
              ] as const;
            });
            return yield* harness.waitForSessionOutcome(threadRef, model);
          }),
        verifyPullRequestIsInternal: (repo, refNumber) =>
          prInspector.verifyPullRequestIsInternal(repo, refNumber),
      });
    })
  );
}
