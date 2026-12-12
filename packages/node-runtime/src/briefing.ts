import { NestorControlPlane } from "@nestor/acidcat/nestor";
import type { DigestItem, ProjectDigestGroup } from "@nestor/acidcat/nestor";
import { Effect, Predicate, Schema } from "effect";

import { CommandRunner } from "./command-runner.ts";
import { OrchestratorAdapterErrorSchema } from "./orchestrator-adapter.ts";

const repoPattern = /^[\w-]+\/[\w.-]+$/u;
const OpenRefs = Schema.fromJsonString(
  Schema.Array(
    Schema.Array(
      Schema.Struct({
        title: Schema.String,
        user: Schema.NullOr(Schema.Struct({ login: Schema.String })),
        number: Schema.Int,
        pull_request: Schema.optionalKey(Schema.Struct({ url: Schema.String })),
      })
    )
  )
);
const OpenPulls = Schema.fromJsonString(
  Schema.Array(
    Schema.Array(
      Schema.Struct({
        number: Schema.Int,
        head: Schema.Struct({
          sha: Schema.String.check(Schema.isPattern(/^[a-f0-9]{40}$/u)),
        }),
      })
    )
  )
);

interface OpenRef {
  readonly dashboard: boolean;
  readonly number: number;
  readonly head: string | null;
}

function describeJob(item: DigestItem): string {
  const ref =
    item.refNumber !== null && item.refNumber > 0 && item.kind !== "docs"
      ? ` #${item.refNumber}`
      : "";
  const reason =
    item.summary?.includes("touches sensitive") === true
      ? " (inspect sensitive file changes before merging)"
      : "";
  return `${item.kind}${ref} — ${item.status.replaceAll("_", " ")}${reason}`;
}

function section(title: string, lines: readonly string[]): string {
  return [`**${title}**`, ...lines.map((line) => `- ${line}`)].join("\n");
}

const expandBatch = (item: DigestItem): readonly DigestItem[] =>
  item.batchRefs?.map(({ number, headRefOid }) => ({
    ...item,
    refNumber: number,
    headSha: headRefOid,
  })) ?? [item];
function currentItems(
  repo: string,
  project: ProjectDigestGroup | undefined,
  refs: readonly OpenRef[]
) {
  const open = new Map(refs.map((ref) => [ref.number, ref]));
  const current = (item: DigestItem) => {
    if (item.repo !== repo) {
      return false;
    }
    if (
      item.refNumber === null ||
      item.refNumber === 0 ||
      item.kind === "docs"
    ) {
      return true;
    }
    const ref = open.get(item.refNumber);
    return (
      ref?.dashboard === false &&
      (ref.head === null || ref.head === item.headSha)
    );
  };
  const blocked = project?.blocked.flatMap(expandBatch).filter(current) ?? [];
  const review =
    project?.worthReview.flatMap(expandBatch).filter(current) ?? [];
  const pending = project?.pending?.flatMap(expandBatch).filter(current) ?? [];
  return { blocked, review, pending };
}

function formatBriefing(
  repo: string,
  project: ProjectDigestGroup | undefined,
  refs: readonly OpenRef[]
) {
  const { blocked, review, pending } = currentItems(repo, project, refs);
  const classified = new Set(
    [...blocked, ...review, ...pending]
      .filter((item) => item.kind !== "docs")
      .map((item) => item.refNumber)
  );
  const outstanding = refs.filter(
    (ref) => !ref.dashboard && !classified.has(ref.number)
  );
  const lines = [`# Nestor · ${repo}`];
  const actions = [...blocked, ...review].map(describeJob).toSorted();
  const pendingLines = pending.length
    ? pending.map(describeJob).toSorted()
    : ["No pending jobs."];
  lines.push(
    section(
      "Needs your attention",
      actions.length
        ? actions
        : ["No review or blocker matches the current GitHub revisions."]
    ),
    section(
      "In progress",
      project?.pending === undefined
        ? ["The Worker did not report pending jobs. Queue status is unknown."]
        : pendingLines
    )
  );
  if (outstanding.length) {
    lines.push(
      section(
        "Awaiting classification · check before merging",
        outstanding
          .map((ref) =>
            ref.head === null
              ? `Issue #${ref.number}`
              : `PR #${ref.number} at ${ref.head.slice(0, 10)}`
          )
          .toSorted()
      )
    );
  }
  const dashboards = refs.filter((ref) => ref.dashboard);
  if (dashboards.length) {
    lines.push(
      section(
        "Ignored",
        dashboards.map((ref) => `Renovate dashboard #${ref.number}`).toSorted()
      )
    );
  }
  const shipped =
    project?.shipped
      .filter((item) => item.repo === repo)
      .toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .slice(0, 5) ?? [];
  if (shipped.length) {
    lines.push(
      section(
        "Recent completions",
        shipped.map(
          (item) => `${item.updatedAt.slice(0, 10)} · ${describeJob(item)}`
        )
      )
    );
  }
  return lines
    .join("\n\n")
    .replaceAll(
      /#(?<ref>\d+)/gu,
      `[#$1](https://github.com/${repo}/issues/$1)`
    );
}

const readSnapshot = Effect.fn("Nestor.readSnapshot")(function* (
  repo: string,
  includeSeen: boolean
) {
  if (!repoPattern.test(repo) || repo.endsWith("/..") || repo.endsWith("/.")) {
    return yield* Effect.fail(
      OrchestratorAdapterErrorSchema.make({
        message: "Expected --repo owner/name.",
      })
    );
  }
  const control = yield* NestorControlPlane;
  const runner = yield* CommandRunner;
  const digest = yield* control.digestGet({
    repo,
    includeSeen,
    includePending: true,
  });
  const failure = OrchestratorAdapterErrorSchema.make({
    message: "Could not verify open GitHub issues and pull requests.",
  });
  const readPages = Effect.fnUntraced(function* (endpoint: "issues" | "pulls") {
    const result = yield* runner
      .run({
        command: "gh",
        args: [
          "api",
          "--paginate",
          "--slurp",
          `repos/${repo}/${endpoint}?state=open&per_page=100`,
        ],
      })
      .pipe(Effect.mapError(() => failure));
    if (result.exitCode !== 0) {
      return yield* Effect.fail(failure);
    }
    return result.stdout;
  });
  // BOUNDARY: GitHub issues include pull requests and untrusted contributor text.
  const pages = yield* Schema.decodeUnknownEffect(OpenRefs)(
    yield* readPages("issues")
  ).pipe(Effect.mapError(() => failure));
  // BOUNDARY: Only the current GitHub head can carry a review decision.
  const pulls = yield* Schema.decodeUnknownEffect(OpenPulls)(
    yield* readPages("pulls")
  ).pipe(Effect.mapError(() => failure));
  return {
    project: digest.projects.find((group) => group.repo === repo),
    refs: [
      ...pages
        .flat()
        .filter((ref) => ref.pull_request === undefined)
        .map((ref) => ({
          dashboard:
            ref.user?.login === "renovate[bot]" &&
            ref.title === "Dependency Dashboard",
          number: ref.number,
          head: null,
        })),
      ...pulls.flat().map((pr) => ({
        dashboard: false,
        number: pr.number,
        head: pr.head.sha,
      })),
    ],
  };
});

export const readBriefing = Effect.fn("Nestor.readBriefing")(function* (
  repo: string
) {
  const { project, refs } = yield* readSnapshot(repo, true);
  return formatBriefing(repo, project, refs);
});

function decisionAdvice(item: DigestItem, threshold: number | undefined) {
  const result =
    /\[[@\w/.-]+ decision=(?<choice>automerge|block|needs_review) risk=(?<risk>low|medium|high) confidence=(?<score>0(?:\.\d+)?|1(?:\.0+)?) breaking=(?<breaking>true|false) redFlags=(?<flags>true|false)\]$/u.exec(
      item.summary ?? ""
    );
  if (result?.groups) {
    const { choice, risk, score, breaking, flags } = result.groups;
    if (
      breaking === "true" ||
      flags === "true" ||
      risk === "high" ||
      choice === "block"
    ) {
      return "The classifier flagged risk. Keep this blocked until you inspect the diff. Request changes or investigate?";
    }
    if (
      choice === "automerge" &&
      threshold !== undefined &&
      Number(score) < threshold
    ) {
      return `Auto-merge scored ${Number((Number(score) * 100).toFixed(2))}% against the ${Number((threshold * 100).toFixed(2))}% threshold. Review the diff before approving. Approve this revision, investigate or dismiss?`;
    }
  }
  if (item.status === "failed" || item.status === "blocked") {
    return "Automation stopped. Inspect the failure before retrying. Investigate or dismiss?";
  }
  if (item.kind === "issue") {
    return "This issue needs human triage. Check the request before assigning work. Investigate or dismiss?";
  }
  if (item.summary?.includes("touches sensitive") === true) {
    return "Sensitive files changed. Inspect the diff before approving. Investigate or request changes?";
  }
  if (item.summary?.includes("Classification unavailable") === true) {
    return "Classification failed. Review manually or retry classification?";
  }
  return "Nestor could not approve this change automatically. Review it before proceeding. Investigate or dismiss?";
}

export const readDecisions = Effect.fn("Nestor.readDecisions")(function* (
  repo: string
) {
  const { project, refs } = yield* readSnapshot(repo, false);
  const { blocked, review } = currentItems(repo, project, refs);
  const items = [
    ...blocked,
    ...review.filter((item) => {
      const summary = item.summary ?? "";
      if (item.kind === "issue") {
        return !/\[triage=[^\]]+ actionable=false conf=[0-9.]+\]$/u.test(
          summary
        );
      }
      return !/^PR #\d+ \((?:renovate_routine|renovate_major|agent)\): (?:CI status check rollup is |Awaiting completed cross-model review approval before merge\.)/u.test(
        summary
      );
    }),
  ];
  if (items.length === 0) {
    return [];
  }
  const plane = yield* NestorControlPlane;
  const config = yield* plane.configGet({ key: "automerge" });
  const value = config.entries.find((entry) => entry.key === "automerge")?.value
    .minConfidence;
  const threshold = Predicate.isNumber(value) ? value : undefined;
  return items
    .map((item) => {
      const ref = item.refNumber;
      const isPr = item.kind !== "issue" && item.kind !== "docs";
      const link =
        ref !== null && ref > 0 && item.kind !== "docs"
          ? `[${isPr ? "PR" : "Issue"} #${ref}](https://github.com/${repo}${
              isPr ? "/pull/" : "/issues/"
            }${ref})`
          : item.kind;
      const head =
        isPr && item.headSha !== null && /^[a-f0-9]{40}$/u.test(item.headSha)
          ? ` at ${item.headSha.slice(0, 10)}`
          : "";
      return {
        key: JSON.stringify([item.id, ref, item.headSha, item.status]),
        line: `${link}${head} — ${decisionAdvice(item, threshold)}`,
      };
    })
    .toSorted((a, b) => a.key.localeCompare(b.key));
});
