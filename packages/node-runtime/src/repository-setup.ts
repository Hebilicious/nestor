import { hasKazixReleaseSetup } from "@nestor/acidcat/nestor-control-plane";
import { Effect, Schema } from "effect";

import { CommandRunner } from "./command-runner.ts";
import { OrchestratorAdapterErrorSchema } from "./orchestrator-adapter.ts";

const query = `query RepositorySetup($owner: String!, $name: String!) {
  repository(owner: $owner, name: $name) {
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

function missingSetup(files: typeof Repository.Type) {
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
  const kazix = [files.releaseYml, files.releaseYaml, files.releasePlease].some(
    (workflow) =>
      hasKazixReleaseSetup({
        kazixConfigText:
          [files.appConfig, files.kazixJson].find(
            (entry) => entry !== null && entry.text.trim().length > 0
          )?.text ?? null,
        kazixPklText: files.kazixPkl?.text ?? null,
        releaseWorkflowText: workflow?.text ?? null,
      })
  );
  if (!kazix) {
    gaps.push({ key: "setup:kazix", title: "No Kazix release setup detected" });
  }
  return gaps;
}

export const readRepositorySetup = Effect.fn("Nestor.readRepositorySetup")(
  function* (repo: string) {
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
    return missingSetup(data.repository);
  }
);
