import { createHash } from "node:crypto";
import path from "node:path";

import type { ClaimedJob, ModelCandidate } from "@nestor/acidcat/nestor";
import { Context, Predicate } from "effect";
import type { Effect } from "effect";

import type {
  ExistingOrchestratorRef,
  OrchestratorAdapterError,
  QuotaLimitError,
  ThreadExecutionOutcome,
  ThreadLaunchResult,
} from "./orchestrator-adapter.ts";

export interface HarnessSessionLaunchRequest {
  readonly baseBranch: string;
  readonly branchName: string;
  readonly clientRequestId: string;
  readonly correlationTag: string;
  readonly job: ClaimedJob;
  readonly model: ModelCandidate;
  readonly prompt: string;
  readonly repoPath: string;
  readonly runtimeMode?: "approval-required" | "full-access";
  readonly title: string;
}

/** Pluggable execution harness behind `LaptopOrchestratorPort` (T3 CLI, Codex CLI, Claude CLI, etc.). */
export class OrchestratorHarness extends Context.Service<
  OrchestratorHarness,
  {
    readonly findExistingSession: (
      repoPath: string,
      correlationTag: string
    ) => Effect.Effect<
      ExistingOrchestratorRef | null,
      OrchestratorAdapterError
    >;
    readonly launchSession: (
      request: HarnessSessionLaunchRequest
    ) => Effect.Effect<
      ThreadLaunchResult,
      OrchestratorAdapterError | QuotaLimitError
    >;
    readonly name: string;
    readonly waitForSessionOutcome: (
      sessionRef: string,
      model: ModelCandidate,
      job?: ClaimedJob
    ) => Effect.Effect<
      ThreadExecutionOutcome,
      OrchestratorAdapterError | QuotaLimitError
    >;
  }
>()("nestor/OrchestratorHarness") {}

export interface HarnessComposerOptions {
  readonly defaultBaseBranch?: string;
  readonly reposRoot: string;
}

const SLUG_SEGMENT_PATTERN = /^[A-Za-z0-9._-]+$/u;
const MAX_CORRELATION_TAG_LENGTH = 48;
const MAX_SESSION_TITLE_LENGTH = 80;

/** Compact ASCII correlation tag used in session titles and branch names. */
export function buildCorrelationTag(clientRequestId: string): string {
  const cleaned = clientRequestId.replaceAll(/[^A-Za-z0-9._:/-]+/gu, "-");
  if (
    cleaned.length > 0 &&
    cleaned.length <= MAX_CORRELATION_TAG_LENGTH &&
    !cleaned.includes("..")
  ) {
    return cleaned;
  }
  const digest = createHash("sha256")
    .update(clientRequestId)
    .digest("hex")
    .slice(0, 16);
  return `cid-${digest}`;
}

/** Deterministic session title <= 80 chars carrying `[correlationTag]` for lost-reply lookup. */
export function buildSessionTitle(
  job: ClaimedJob,
  correlationTag: string
): string {
  const tagSuffix = ` [${correlationTag}]`;
  const target =
    job.refNumber === null ? job.kind : `${job.kind} #${String(job.refNumber)}`;
  const summary = (job.summary ?? "Execute maintenance task")
    .replaceAll(/\s+/gu, " ")
    .trim();
  const basePrefix = `${job.repo} ${target}: ${summary}`;
  const available = Math.max(8, MAX_SESSION_TITLE_LENGTH - tagSuffix.length);
  const clipped =
    basePrefix.length > available
      ? `${basePrefix.slice(0, Math.max(1, available - 3))}...`
      : basePrefix;
  return `${clipped}${tagSuffix}`;
}

/** Git-safe branch name derived deterministically from a correlation tag. */
export function buildSessionBranchName(correlationTag: string): string {
  const safe = correlationTag
    .toLowerCase()
    .replaceAll(/[^a-z0-9._-]+/gu, "-")
    .replaceAll(/^-+|-+$/gu, "");
  return `nestor-${safe.length > 0 ? safe : "job"}`;
}

/** Validate `owner/name` repository slug and map to `<reposRoot>/<name>` without traversal. */
export function resolveLocalRepoPath(
  reposRoot: string,
  repo: string
): string | null {
  const parts = repo.split("/");
  if (parts.length !== 2) {
    return null;
  }
  const [owner, name] = parts;
  if (
    !Predicate.isString(owner) ||
    !Predicate.isString(name) ||
    !SLUG_SEGMENT_PATTERN.test(owner) ||
    !SLUG_SEGMENT_PATTERN.test(name) ||
    owner === "." ||
    owner === ".." ||
    name === "." ||
    name === ".."
  ) {
    return null;
  }
  return path.join(reposRoot, name);
}
