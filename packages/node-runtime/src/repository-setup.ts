import {
  DEFAULT_CONVENTIONS_CONFIG,
  hasKazixReleaseSetup,
} from "@nestor/acidcat/nestor-control-plane";
import type { ConventionsConfig } from "@nestor/acidcat/nestor-control-plane";
import { Effect, Schema } from "effect";

import { CommandRunner } from "./command-runner.ts";
import { OrchestratorAdapterErrorSchema } from "./orchestrator-adapter.ts";

const query = `query RepositorySetup($owner: String!, $name: String!) {
  repository(owner: $owner, name: $name) {
    description createdAt stargazerCount homepageUrl
    pullRequests(first:100,states:OPEN,orderBy:{field:UPDATED_AT,direction:DESC}) {
      nodes {number headRefName labels(first:15){nodes{name}} author {login __typename} viewerDidAuthor authorAssociation createdAt updatedAt isCrossRepository
        commits(last:1){nodes{commit{oid statusCheckRollup{state}}}}
      }
    }
    readme: object(expression: "HEAD:README.md") { ... on Blob { text } }
    proto: object(expression: "HEAD:.prototools") { ... on Blob { text } }
    moon: object(expression: "HEAD:.moon/workspace.yml") { __typename }
    moonYaml: object(expression: "HEAD:.moon/workspace.yaml") { __typename }
    website: object(expression: "HEAD:website") { __typename }
    agents: object(expression: "HEAD:AGENTS.md") { ... on Blob { text } }
    skills: object(expression: "HEAD:.agents/skills") {
      ... on Tree { entries { object { ... on Tree { entries { name type } } } } }
    }
    appConfig: object(expression: "HEAD:.kazix/config.json") { ... on Blob { text } }
    kazixJson: object(expression: "HEAD:kazix.json") { ... on Blob { text } }
    kazixPkl: object(expression: "HEAD:kazix.pkl") { ... on Blob { text } }
    releaseYml: object(expression: "HEAD:.github/workflows/release.yml") { ... on Blob { text } }
    releaseYaml: object(expression: "HEAD:.github/workflows/release.yaml") { ... on Blob { text } }
    releasePlease: object(expression: "HEAD:.github/workflows/release-please.yml") { ... on Blob { text } }
  }
}`;

const BlobText = Schema.NullOr(Schema.Struct({ text: Schema.String }));
const SkillTree = Schema.Struct({
  entries: Schema.optionalKey(
    Schema.Array(Schema.Struct({ name: Schema.String, type: Schema.String }))
  ),
});
const Repository = Schema.Struct({
  pullRequests: Schema.Struct({
    nodes: Schema.Array(
      Schema.Struct({
        number: Schema.Int,
        headRefName: Schema.String,
        labels: Schema.Struct({
          nodes: Schema.Array(Schema.Struct({ name: Schema.String })),
        }),
        author: Schema.NullOr(
          Schema.Struct({ login: Schema.String, __typename: Schema.String })
        ),
        viewerDidAuthor: Schema.Boolean,
        authorAssociation: Schema.String,
        createdAt: Schema.String,
        updatedAt: Schema.String,
        isCrossRepository: Schema.Boolean,
        commits: Schema.Struct({
          nodes: Schema.Array(
            Schema.Struct({
              commit: Schema.Struct({
                oid: Schema.String,
                statusCheckRollup: Schema.NullOr(
                  Schema.Struct({ state: Schema.String })
                ),
              }),
            })
          ),
        }),
      })
    ),
  }),
  description: Schema.NullOr(Schema.String),
  createdAt: Schema.String,
  stargazerCount: Schema.Int,
  homepageUrl: Schema.NullOr(Schema.String),
  readme: BlobText,
  proto: BlobText,
  moon: Schema.NullOr(Schema.Struct({ __typename: Schema.String })),
  moonYaml: Schema.NullOr(Schema.Struct({ __typename: Schema.String })),
  website: Schema.NullOr(Schema.Struct({ __typename: Schema.String })),
  agents: BlobText,
  skills: Schema.NullOr(
    Schema.Struct({
      entries: Schema.Array(
        Schema.Struct({ object: Schema.NullOr(SkillTree) })
      ),
    })
  ),
  appConfig: BlobText,
  kazixJson: BlobText,
  kazixPkl: BlobText,
  releaseYml: BlobText,
  releaseYaml: BlobText,
  releasePlease: BlobText,
});
const ResponseSchema = Schema.fromJsonString(
  Schema.Struct({
    data: Schema.Struct({ repository: Repository }),
    errors: Schema.optionalKey(Schema.Tuple([])),
  })
);

function hasConfiguredReleaseWorkflow(
  files: typeof Repository.Type,
  conventions: ConventionsConfig
): boolean {
  const { release } = conventions;
  if (release.tool === "none") {
    return true;
  }
  const workflows = [files.releaseYml, files.releaseYaml, files.releasePlease];
  if (release.tool === "kazix") {
    return workflows.some((workflow) =>
      hasKazixReleaseSetup({
        kazixConfigText:
          [files.appConfig, files.kazixJson].find(
            (entry) => entry !== null && entry.text.trim().length > 0
          )?.text ?? null,
        kazixPklText: files.kazixPkl?.text ?? null,
        releaseWorkflowText: workflow?.text ?? null,
      })
    );
  }
  return workflows.some((workflow) => {
    const text = workflow?.text ?? null;
    if (text === null || text.trim().length === 0) {
      return false;
    }
    if (release.workflowMarkers.length === 0) {
      return true;
    }
    return release.workflowMarkers.some((marker) => text.includes(marker));
  });
}

function missingSetup(
  files: typeof Repository.Type,
  conventions: ConventionsConfig
) {
  const gaps = [];
  const skills = files.skills?.entries.some(
    ({ object }) =>
      object?.entries?.some(
        ({ name, type }) => name === "SKILL.md" && type === "blob"
      ) === true
  );
  if (skills !== true) {
    gaps.push({
      key: "setup:skills",
      title: "No project skills in .agents/skills",
    });
  }
  if ((files.agents?.text.trim() ?? "") === "") {
    gaps.push({ key: "setup:agents", title: "Missing or empty AGENTS.md" });
  }
  if (conventions.release.tool !== "none") {
    const hasRelease = hasConfiguredReleaseWorkflow(files, conventions);
    if (!hasRelease) {
      const gapKey =
        conventions.release.tool === "kazix"
          ? "setup:kazix"
          : `setup:${conventions.release.tool}`;
      gaps.push({
        key: gapKey,
        title: `No ${conventions.release.label} release setup detected`,
      });
    }
  }
  return gaps;
}

function projectProfile(
  files: typeof Repository.Type,
  conventions: ConventionsConfig
) {
  const gaps = missingSetup(files, conventions);
  const pins: Record<string, string> = {};
  for (const line of (files.proto?.text ?? "").split("\n")) {
    if (line.trimStart().startsWith("[")) {
      break;
    }
    const match =
      /^\s*(?<tool>[\w-]+)\s*=\s*["'](?<version>[\w.+-]+)["']/u.exec(
        line
      )?.groups;
    if (match?.tool !== undefined && match.version !== undefined) {
      pins[match.tool] = match.version;
    }
  }
  const readme = files.readme?.text.trim() ?? "";
  const releaseReady =
    conventions.release.tool === "none" ||
    !gaps.some(
      (g) =>
        g.key === "setup:kazix" || g.key === `setup:${conventions.release.tool}`
    );
  return {
    gaps,
    pulls: new Map(files.pullRequests.nodes.map((pr) => [pr.number, pr])),
    overview: {
      purpose: files.description ?? readme.slice(0, 650),
      stars: files.stargazerCount,
      created: files.createdAt,
      setup: {
        kazix: releaseReady,
        releaseTool: conventions.release.label,
        releaseSetup: releaseReady,
        skills: !gaps.some((g) => g.key === "setup:skills"),
        agents: !gaps.some((g) => g.key === "setup:agents"),
        proto: files.proto !== null,
        pins,
        moon:
          files.moon?.__typename === "Blob" ||
          files.moonYaml?.__typename === "Blob",
        readme: readme.length > 0,
        websiteSource: files.website?.__typename === "Tree",
        homepage: files.homepageUrl,
      },
    },
  };
}

export const readRepositorySetup = Effect.fn("Nestor.readRepositorySetup")(
  function* (
    repo: string,
    conventions: ConventionsConfig = DEFAULT_CONVENTIONS_CONFIG
  ) {
    const runner = yield* CommandRunner;
    const [owner, name] = repo.split("/");
    const failure = OrchestratorAdapterErrorSchema.make({
      message: `Could not verify repository setup for ${repo}.`,
    });
    const result = yield* runner
      .run({
        command: "gh",
        args: [
          "api",
          "graphql",
          "-f",
          `owner=${owner}`,
          "-f",
          `name=${name}`,
          "-f",
          `query=${query}`,
        ],
      })
      .pipe(Effect.mapError(() => failure));
    if (result.exitCode !== 0) {
      return yield* Effect.fail(failure);
    }
    // BOUNDARY: Missing objects are valid, but partial GitHub responses cannot establish absence.
    const { data } = yield* Schema.decodeUnknownEffect(ResponseSchema)(
      result.stdout
    ).pipe(Effect.mapError(() => failure));
    return projectProfile(data.repository, conventions);
  }
);
