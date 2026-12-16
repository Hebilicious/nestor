import { Effect, Option, Schema } from "effect";

import { CommandRunner } from "./command-runner.ts";
import { OrchestratorAdapterErrorSchema } from "./orchestrator-adapter.ts";

const query = `query BriefingEvidence($owner:String!,$name:String!,$ids:[ID!]!){
 repository(owner:$owner,name:$name){
   isPrivate
   defaultBranchRef {name target {... on Commit {
     oid committedDate statusCheckRollup {...Checks}
     history(first:20){nodes{messageHeadline committedDate}}
   }}}
   latestRelease {tagName publishedAt}
 }
 nodes(ids:$ids){
   ... on Issue { number state author {login __typename ... on User {databaseId}} authorAssociation createdAt updatedAt body
     comments(last:3){totalCount nodes{author{login} createdAt body}}
     timelineItems(last:10,itemTypes:[CROSS_REFERENCED_EVENT]){nodes{...Cross}}
   }
   ... on PullRequest { number state author {login __typename ... on User {databaseId}} authorAssociation createdAt updatedAt body
     comments(last:3){totalCount nodes{author{login} createdAt body}}
     timelineItems(last:10,itemTypes:[CROSS_REFERENCED_EVENT]){nodes{...Cross}}
     files(first:20){nodes{path}}
     baseRefName baseRefOid viewerDidAuthor isCrossRepository headRefOid isDraft mergeable reviewDecision
     latestReviews(last:5){nodes{author{login} state submittedAt commit{oid}}}
     closingIssuesReferences(first:10){nodes{number title state url}}
     commits(last:1){nodes{commit{oid statusCheckRollup{...Checks}}}}
   }
 }
}
fragment Cross on CrossReferencedEvent {source {
 ... on Issue {number title state url}
 ... on PullRequest {number title state url}
}}
fragment Checks on StatusCheckRollup {state contexts(first:30){totalCount nodes{
 ... on CheckRun {name status conclusion steps(first:15){nodes{name conclusion}}}
 ... on StatusContext {context state}
}}}
`;

const Author = Schema.NullOr(Schema.Struct({ login: Schema.String }));
const Link = Schema.Struct({
  number: Schema.Int,
  title: Schema.String,
  state: Schema.String,
  url: Schema.String,
});
const Check = Schema.Union([
  Schema.Struct({
    name: Schema.String,
    status: Schema.String,
    steps: Schema.optionalKey(
      Schema.Struct({
        nodes: Schema.Array(
          Schema.Struct({
            name: Schema.String,
            conclusion: Schema.NullOr(Schema.String),
          })
        ),
      })
    ),
    conclusion: Schema.NullOr(Schema.String),
  }),
  Schema.Struct({ context: Schema.String, state: Schema.String }),
]);
const Commit = {
  oid: Schema.String,
  statusCheckRollup: Schema.NullOr(
    Schema.Struct({
      state: Schema.String,
      contexts: Schema.Struct({
        totalCount: Schema.Int,
        nodes: Schema.Array(Check),
      }),
    })
  ),
};
const common = {
  number: Schema.Int,
  state: Schema.Literal("OPEN"),
  author: Schema.NullOr(
    Schema.Struct({
      login: Schema.String,
      __typename: Schema.String,
      databaseId: Schema.optionalKey(Schema.NullOr(Schema.Int)),
    })
  ),
  authorAssociation: Schema.String,
  createdAt: Schema.String,
  updatedAt: Schema.String,
  body: Schema.String,
  comments: Schema.Struct({
    totalCount: Schema.Int,
    nodes: Schema.Array(
      Schema.Struct({
        author: Author,
        createdAt: Schema.String,
        body: Schema.String,
      })
    ),
  }),
  timelineItems: Schema.Struct({
    nodes: Schema.Array(Schema.Struct({ source: Link })),
  }),
};
const PullRequest = Schema.Struct({
  ...common,
  files: Schema.Struct({
    nodes: Schema.Array(Schema.Struct({ path: Schema.String })),
  }),
  baseRefName: Schema.String,
  baseRefOid: Schema.String.check(Schema.isPattern(/^[a-f0-9]{40}$/u)),
  viewerDidAuthor: Schema.Boolean,
  isCrossRepository: Schema.Boolean,
  headRefOid: Schema.String,
  isDraft: Schema.Boolean,
  mergeable: Schema.String,
  reviewDecision: Schema.NullOr(Schema.String),
  latestReviews: Schema.Struct({
    nodes: Schema.Array(
      Schema.Struct({
        author: Author,
        state: Schema.String,
        submittedAt: Schema.NullOr(Schema.String),
        commit: Schema.NullOr(Schema.Struct({ oid: Schema.String })),
      })
    ),
  }),
  closingIssuesReferences: Schema.Struct({ nodes: Schema.Array(Link) }),
  commits: Schema.Struct({
    nodes: Schema.Tuple([Schema.Struct({ commit: Schema.Struct(Commit) })]),
  }),
});
const Issue = Schema.Struct({
  ...common,
  headRefOid: Schema.optionalKey(Schema.Never),
});
const Snapshot = Schema.fromJsonString(
  Schema.Struct({
    errors: Schema.optionalKey(Schema.Tuple([])),
    data: Schema.Struct({
      repository: Schema.Struct({
        isPrivate: Schema.Boolean,
        defaultBranchRef: Schema.Struct({
          name: Schema.String,
          target: Schema.Struct({
            ...Commit,
            committedDate: Schema.String,
            history: Schema.Struct({
              nodes: Schema.Array(
                Schema.Struct({
                  messageHeadline: Schema.String,
                  committedDate: Schema.String,
                })
              ),
            }),
          }),
        }),
        latestRelease: Schema.NullOr(
          Schema.Struct({
            tagName: Schema.String,
            publishedAt: Schema.NullOr(Schema.String),
          })
        ),
      }),
      nodes: Schema.Array(Schema.Union([PullRequest, Issue])),
    }),
  })
);
const Contributors = Schema.fromJsonString(
  Schema.Array(
    Schema.Array(
      Schema.Struct({ login: Schema.String, contributions: Schema.Int })
    )
  )
);
type WorkItem = typeof Issue.Type | typeof PullRequest.Type;
interface EvidenceRef {
  readonly number: number;
  readonly nodeId: string;
  readonly head: string | null;
}

function checkSummary(
  commit: (typeof PullRequest.Type)["commits"]["nodes"][0]["commit"]
) {
  const rollup = commit.statusCheckRollup;
  if (rollup === null || rollup.contexts.totalCount === 0) {
    return { state: "NO_CHECKS" };
  }
  return {
    state: rollup.state,
    total: rollup.contexts.totalCount,
    checks: rollup.contexts.nodes,
  };
}

export function authorship(
  pr: Pick<typeof PullRequest.Type, "viewerDidAuthor" | "authorAssociation"> & {
    readonly author: { readonly __typename: string } | null;
  }
) {
  return {
    ownPR: pr.viewerDidAuthor || pr.authorAssociation === "OWNER",
    bot: pr.author?.__typename === "Bot",
  };
}

function pullFacts(pr: typeof PullRequest.Type) {
  return {
    changedPaths: pr.files.nodes.map(({ path }) => path),
    base: pr.baseRefName,
    ...authorship(pr),
    crossRepository: pr.isCrossRepository,
    draft: pr.isDraft,
    mergeable: pr.mergeable,
    ci: checkSummary(pr.commits.nodes[0].commit),
    reviewDecision: pr.reviewDecision,
    reviews: pr.latestReviews.nodes.map(
      ({ author, state, submittedAt, commit }) => ({
        author: author?.login,
        state,
        submittedAt,
        onCurrentHead: commit?.oid === pr.headRefOid,
      })
    ),
    closes: pr.closingIssuesReferences.nodes,
  };
}
function itemFacts(item: WorkItem, contributors: ReadonlyMap<string, number>) {
  const author =
    item.author?.__typename === "Bot" && !item.author.login.endsWith("[bot]")
      ? `${item.author.login}[bot]`
      : (item.author?.login ?? null);
  const details = {
    author,
    authorId: item.author?.databaseId,
    association: item.authorAssociation,
    contributions:
      author === null ? null : (contributors.get(author.toLowerCase()) ?? 0),
    opened: item.createdAt,
    updated: item.updatedAt,
    body: item.body.replaceAll(/<!--[\s\S]*?-->/gu, "").trim(),
    comments: item.comments,
    crossReferences: item.timelineItems.nodes.map(({ source }) => source),
  };
  return {
    ...details,
    pull: item.headRefOid === undefined ? undefined : pullFacts(item),
  };
}

const Sources = Schema.fromJsonString(
  Schema.Struct({
    data: Schema.Struct({
      repository: Schema.Record(
        Schema.String,
        Schema.NullOr(
          Schema.Struct({
            text: Schema.optionalKey(Schema.NullOr(Schema.String)),
          })
        )
      ),
    }),
  })
);

function sourceQuery(revision: string, changedPaths: Iterable<string>) {
  const paths = new Set(["package.json"]);
  for (const path of changedPaths) {
    if (/^\.github\/workflows\/[\w.-]+\.ya?ml$/u.test(path)) {
      paths.add(path);
    }
    const src = path.indexOf("src/");
    if (
      src !== -1 &&
      /^(?:[\w.-]+\/)*src\/[\w.:/-]+\.(?:ts|js|vue|rs|py|go)$/u.test(path)
    ) {
      paths.add(`${path.slice(0, src)}package.json`);
      paths.add(path);
    }
  }
  const selected = [...paths].slice(0, 12);
  const fields = selected.map(
    (path, i) =>
      `f${i}:object(expression:${JSON.stringify(`${revision}:${path}`)}){... on Blob{text}}`
  );
  return {
    selected,
    query: `query BriefingSource($owner:String!,$name:String!){repository(owner:$owner,name:$name){${fields.join(" ")}}}`,
  };
}

const ToolChanges = Schema.fromJsonString(
  Schema.Struct({
    files: Schema.Array(
      Schema.Struct({
        filename: Schema.String,
        patch: Schema.optionalKey(Schema.String),
      })
    ),
  })
);

function toolingPatches(comparison: typeof ToolChanges.Type) {
  return comparison.files
    .filter(({ filename }) =>
      /^(?:\.github\/workflows\/[\w.-]+\.ya?ml|\.prototools|package\.json|pnpm-workspace\.yaml)$/u.test(
        filename
      )
    )
    .map(({ filename, patch }) => ({
      filename,
      patch:
        patch !== undefined && patch.length <= 8000 ? patch : "unavailable",
    }));
}

export const readBriefingEvidence = Effect.fn("Nestor.readBriefingEvidence")(
  function* (repo: string, refs: readonly EvidenceRef[]) {
    const runner = yield* CommandRunner;
    const failure = OrchestratorAdapterErrorSchema.make({
      message: `Could not verify current GitHub evidence for ${repo}.`,
    });
    const api = Effect.fnUntraced(function* (args: readonly string[]) {
      const result = yield* runner
        .run({ command: "gh", args: ["api", ...args] })
        .pipe(Effect.mapError(() => failure));
      if (result.exitCode !== 0) {
        return yield* Effect.fail(failure);
      }
      return result.stdout;
    });
    const tooling = new Map<number, ReturnType<typeof toolingPatches>>();
    const facts = new Map<number, ReturnType<typeof itemFacts>>();
    if (refs.length === 0) {
      return { tooling, facts, baseline: undefined };
    }
    const [owner, name] = repo.split("/");
    // BOUNDARY: Contributors are commit authors, distinct from GitHub's issue association.
    const pages = yield* Schema.decodeUnknownEffect(Contributors)(
      yield* api([
        "--paginate",
        "--slurp",
        `repos/${repo}/contributors?per_page=100`,
      ])
    ).pipe(Effect.mapError(() => failure));
    const contributors = new Map(
      pages
        .flat()
        .map(({ login, contributions }) => [login.toLowerCase(), contributions])
    );
    let baseline;
    const githubNodeLimit = 100;
    for (let start = 0; start < refs.length; start += githubNodeLimit) {
      const batch = refs.slice(start, start + githubNodeLimit);
      const raw = yield* api([
        "graphql",
        "-f",
        `query=${query}`,
        "-f",
        `owner=${owner}`,
        "-f",
        `name=${name}`,
        ...batch.flatMap(({ nodeId }) => ["-f", `ids[]=${nodeId}`]),
      ]);
      // BOUNDARY: Reject partial or closed references and match checks to the classified commit.
      const { data } = yield* Schema.decodeUnknownEffect(Snapshot)(raw).pipe(
        Effect.mapError(() => failure)
      );
      const { defaultBranchRef, latestRelease } = data.repository;
      if (baseline && baseline.revision !== defaultBranchRef.target.oid) {
        return yield* Effect.fail(failure);
      }
      baseline = {
        isPrivate: data.repository.isPrivate,
        recentCommits: defaultBranchRef.target.history.nodes,
        branch: defaultBranchRef.name,
        revision: defaultBranchRef.target.oid,
        committed: defaultBranchRef.target.committedDate,
        ci: checkSummary(defaultBranchRef.target),
        latestGitHubRelease: latestRelease,
      };
      for (const ref of batch) {
        const item = data.nodes.find((node) => node.number === ref.number);
        if (
          !item ||
          (item.headRefOid ?? null) !== ref.head ||
          (item.headRefOid !== undefined &&
            item.commits.nodes[0].commit.oid !== ref.head)
        ) {
          return yield* Effect.fail(failure);
        }
        const details = itemFacts(item, contributors);
        facts.set(item.number, details);
        if (
          !baseline.isPrivate &&
          item.headRefOid !== undefined &&
          !item.isCrossRepository &&
          details.author === "renovate[bot]"
        ) {
          // BOUNDARY: GitHub comparisons are pinned to both commits and may omit patches.
          const comparison = yield* api([
            "--cache",
            "24h",
            `repos/${repo}/compare/${item.baseRefOid}...${item.headRefOid}`,
          ]).pipe(
            Effect.flatMap(Schema.decodeUnknownEffect(ToolChanges)),
            Effect.option
          );
          if (Option.isSome(comparison)) {
            tooling.set(item.number, toolingPatches(comparison.value));
          }
        }
      }
    }
    if (!baseline || baseline.isPrivate) {
      return { tooling, facts, baseline };
    }
    const source = sourceQuery(
      baseline.revision,
      [...facts.values()].flatMap((item) => item.pull?.changedPaths ?? [])
    );
    // BOUNDARY: GitHub returns null for paths absent at the default branch revision.
    const snapshot = yield* api([
      "graphql",
      "-f",
      `query=${source.query}`,
      "-f",
      `owner=${owner}`,
      "-f",
      `name=${name}`,
    ]).pipe(Effect.flatMap(Schema.decodeUnknownEffect(Sources)), Effect.option);
    const excerpts = Option.isSome(snapshot)
      ? source.selected.flatMap((path, i) => {
          const content = snapshot.value.data.repository[`f${i}`]?.text;
          return content !== undefined && content !== null
            ? [
                {
                  path,
                  excerpt: content.slice(0, 4000),
                  truncated: content.length > 4000,
                },
              ]
            : [];
        })
      : [];
    return { tooling, facts, baseline: { ...baseline, excerpts } };
  }
);
